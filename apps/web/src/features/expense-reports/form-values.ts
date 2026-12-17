import {
  ApiError,
  type ExpenseReportDetail,
  type FieldError,
  type UpdateExpenseReportInput,
} from '@/api/index.ts'
import { formatYuan } from '@/features/expense-reports/display.ts'

type ItemType = ExpenseReportDetail['items'][number]['expenseType']

export function draftSaveFailure(error: Error) {
  if (error instanceof ApiError) {
    if (error.kind === 'refresh') return error.message
    if (error.kind === 'http' && error.status && error.status < 500 && error.status !== 401) {
      return error.message
    }
  }
  // 超时或响应丢失时服务端可能已经写入，不引导用户直接再提交一次。
  return '暂时无法确认保存结果。已保留填写内容，请先核对报销单列表，避免重复保存。'
}

interface DraftItemValues {
  id?: string
  expenseTypeId?: string
  amountYuan?: string
  incurredOn?: string
  description?: string
}

export interface DraftFormValues {
  reason?: string
  items: DraftItemValues[]
}

type FieldName =
  | ['reason']
  | ['items']
  | ['items', number, 'expenseTypeId' | 'amountYuan' | 'incurredOn' | 'description']
export type FormIssue = { name: FieldName; errors: string[] }

const shanghaiCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function expenseDateRange(now = new Date()) {
  const parts = Object.fromEntries(
    shanghaiCalendar.formatToParts(now).map(({ type, value }) => [type, value]),
  )
  const max = `${parts.year}-${parts.month}-${parts.day}`
  // 先按上海时区确定“今天”，再用 UTC 做日历减法，避免浏览器本地时区影响日期边界。
  const earliest = new Date(max + 'T00:00:00Z')
  earliest.setUTCDate(earliest.getUTCDate() - 90)
  return { min: earliest.toISOString().slice(0, 10), max }
}

export function initialDraftValues(report?: ExpenseReportDetail): DraftFormValues {
  if (!report) return { reason: '', items: [{}] }
  return {
    reason: report.reason,
    items: report.items.map((item) => ({
      id: item.id,
      expenseTypeId: item.expenseType.id,
      amountYuan: formatYuan(item.amountCents),
      incurredOn: item.incurredOn,
      description: item.description,
    })),
  }
}

export function typeChoices(types: ItemType[], original?: ItemType) {
  // 只有原来的那条明细能保留已停用的类型。新增行不能借用另一条明细的选择。
  const choices = types.filter((type) => type.enabled || type.id === original?.id)
  if (original && !choices.some((type) => type.id === original.id)) choices.push(original)
  return choices.map((type) => ({
    value: type.id,
    label: type.enabled ? type.name : `${type.name}（已停用）`,
  }))
}

// 拆开元和角分，避免 1.15 * 100 的浮点误差把金额少算一分。
function parseYuan(value: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!match) return undefined
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return cents >= 1 && cents <= 5_000_000 ? cents : undefined
}

function validDate(value: string, range: ReturnType<typeof expenseDateRange>) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < range.min || value > range.max) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function prepareDraft(
  values: DraftFormValues,
  types: ItemType[],
  report?: ExpenseReportDetail,
  now = new Date(),
): { input: UpdateExpenseReportInput; issues?: never } | { input?: never; issues: FormIssue[] } {
  const issues: FormIssue[] = []
  const reason = (values.reason ?? '').trim()
  if (!reason || Array.from(reason).length > 50)
    issues.push({ name: ['reason'], errors: ['请输入 1～50 字的事由'] })
  if (values.items.length < 1 || values.items.length > 20)
    issues.push({ name: ['items'], errors: ['请保留 1～20 条明细'] })

  const range = expenseDateRange(now)
  const items: UpdateExpenseReportInput['items'] = []
  values.items.forEach((row, index) => {
    const original = report?.items.find((item) => row.id === item.id)
    const expenseTypeId = row.expenseTypeId ?? ''
    const amountCents = parseYuan(row.amountYuan ?? '')
    const incurredOn = row.incurredOn ?? ''
    const description = row.description ?? ''
    if (!typeChoices(types, original?.expenseType).some((type) => type.value === expenseTypeId))
      issues.push({ name: ['items', index, 'expenseTypeId'], errors: ['请选择可用的报销类型'] })
    if (amountCents === undefined)
      issues.push({
        name: ['items', index, 'amountYuan'],
        errors: ['请输入 0.01～50,000.00 元，最多两位小数'],
      })
    if (!validDate(incurredOn, range))
      issues.push({
        name: ['items', index, 'incurredOn'],
        errors: ['请选择北京时间今天或之前 90 天内的日期'],
      })
    if (Array.from(description).length > 100)
      issues.push({ name: ['items', index, 'description'], errors: ['说明最多 100 字'] })
    if (amountCents !== undefined) {
      // 编辑接口按完整明细集合保存。旧行跟随自己的 ID，移除或重排其他行后仍能匹配原记录。
      items.push({
        ...(original && { id: original.id }),
        expenseTypeId,
        amountCents,
        incurredOn,
        description,
      })
    }
  })
  return issues.length ? { issues } : { input: { reason, items } }
}

// 后端金额字段用分；页面输入框用元。无法定位到输入框的明细错误显示在明细列表下方。
export function serverFormIssues(fieldErrors: FieldError[]): FormIssue[] {
  const issues: FormIssue[] = []
  for (const { path, message } of fieldErrors) {
    const [root, row, field] = path
    let name: FieldName
    let hint = message
    if (root === 'reason') name = ['reason']
    else if (root !== 'items') continue
    else if (typeof row === 'number' && field === 'amountCents') name = ['items', row, 'amountYuan']
    else if (
      typeof row === 'number' &&
      (field === 'expenseTypeId' || field === 'incurredOn' || field === 'description')
    )
      name = ['items', row, field]
    else {
      name = ['items']
      if (typeof row === 'number') hint = `第 ${row + 1} 条明细：${message}`
    }
    const existing = issues.find(
      (issue) =>
        issue.name.every((part, i) => part === name[i]) && issue.name.length === name.length,
    )
    if (existing) existing.errors.push(hint)
    else issues.push({ name, errors: [hint] })
  }
  return issues
}
