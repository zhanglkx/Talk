import { describe, expect, it } from 'vitest'
import type { ExpenseReportDetail } from '@/api/index.ts'
import {
  expenseDateRange,
  initialDraftValues,
  prepareDraft,
  serverFormIssues,
  typeChoices,
  type DraftFormValues,
} from '@/features/expense-reports/form-values.ts'

const beforeMidnight = new Date('2024-03-01T15:59:59.999Z')
const midnight = new Date('2024-03-01T16:00:00.000Z')
const enabled = { id: 'type-enabled', name: '交通', enabled: true }
const disabled = { id: 'type-disabled', name: '住宿', enabled: false }
const types = [enabled, disabled]
const row = { expenseTypeId: enabled.id, amountYuan: '0.10', incurredOn: '2024-03-01' }
const form: DraftFormValues = { reason: ' 出差 ', items: [row] }
const detail: ExpenseReportDetail = {
  id: 'report',
  reason: '拜访',
  status: 'draft',
  totalCents: 100,
  createdAt: '2024-03-01T00:00:00Z',
  updatedAt: '2024-03-01T00:00:00Z',
  items: [
    {
      id: 'old',
      expenseType: disabled,
      amountCents: 100,
      incurredOn: row.incurredOn,
      description: '',
    },
  ],
}

describe('草稿表单与保存请求', () => {
  it('新建从一行空明细开始，0.10、0.20 与 1.15 元按整数分提交', () => {
    expect(initialDraftValues().items).toEqual([{}])
    const values = {
      ...form,
      items: ['0.10', '0.20', '1.15'].map((amountYuan) => ({ ...row, amountYuan })),
    }
    const { input } = prepareDraft(values, types, undefined, midnight)
    expect(input?.reason).toBe('出差')
    expect(input?.items.map((item) => item.amountCents)).toEqual([10, 20, 115])
    expect(input?.items[0]).toEqual({
      expenseTypeId: enabled.id,
      amountCents: 10,
      incurredOn: row.incurredOn,
      description: '',
    })
  })

  it('接受金额上下限，拒绝超出范围、负数、指数和多余的小数位', () => {
    for (const amountYuan of ['0.01', '50000.00']) {
      expect(
        prepareDraft({ ...form, items: [{ ...row, amountYuan }] }, types, undefined, midnight)
          .issues,
      ).toBeUndefined()
    }
    for (const amountYuan of ['', '0.00', '50000.01', '-1', '1.234', '1e2']) {
      const result = prepareDraft(
        { ...form, items: [row, { ...row, amountYuan }] },
        types,
        undefined,
        midnight,
      )
      expect(result.issues?.map((issue) => issue.name)).toEqual([['items', 1, 'amountYuan']])
    }
  })

  it('按北京时间跨日，接受第 90 天和闰日，拒绝明天、第 91 天和不存在的日期', () => {
    expect(expenseDateRange(beforeMidnight).max).toBe('2024-03-01')
    expect(expenseDateRange(midnight)).toEqual({ min: '2023-12-03', max: '2024-03-02' })
    for (const [incurredOn, valid] of [
      ['2023-12-03', true],
      ['2024-03-02', true],
      ['2024-02-29', true],
      ['2023-12-02', false],
      ['2024-03-03', false],
      ['2024-02-30', false],
      ['', false],
    ] as const) {
      const result = prepareDraft(
        { ...form, items: [{ ...row, incurredOn }] },
        types,
        undefined,
        midnight,
      )
      expect(Boolean(result.input), incurredOn).toBe(valid)
    }
  })

  it('事由按去空白后的码点计长，说明保留空白，明细最多 20 行', () => {
    const boundary = {
      reason: ' ' + '🚕'.repeat(50) + ' ',
      items: Array.from({ length: 20 }, () => ({ ...row, description: '🚕'.repeat(99) + ' ' })),
    }
    const valid = prepareDraft(boundary, types, undefined, midnight)
    expect(valid.input?.items).toHaveLength(20)
    expect(valid.input?.items[0].description?.endsWith(' ')).toBe(true)
    for (const reason of ['   ', '🚕'.repeat(51)]) {
      expect(
        prepareDraft({ ...form, reason }, types, undefined, midnight).issues?.[0].name,
      ).toEqual(['reason'])
    }
    expect(
      prepareDraft(
        { ...form, items: [{ ...row, description: '🚕'.repeat(101) }] },
        types,
        undefined,
        midnight,
      ).issues?.[0].name,
    ).toEqual(['items', 0, 'description'])
    for (const items of [[], [...boundary.items, row]]) {
      expect(prepareDraft({ ...form, items }, types, undefined, midnight).issues?.[0].name).toEqual(
        ['items'],
      )
    }
  })

  it('编辑保留原行 ID 和停用类型，删除旧行后新增行不带 ID，提交顺序跟随表单', () => {
    const existing = initialDraftValues(detail)
    expect(existing.items[0]).toEqual({
      id: 'old',
      expenseTypeId: disabled.id,
      amountYuan: '1.00',
      incurredOn: row.incurredOn,
      description: '',
    })
    const changed = { ...existing, items: [row, ...existing.items] }
    const saved = prepareDraft(changed, types, detail, midnight)
    expect(saved.input?.items.map((item) => item.id)).toEqual([undefined, 'old'])
    expect(saved.input?.items[1].expenseTypeId).toBe(disabled.id)
    const replaced = prepareDraft({ ...existing, items: [row] }, types, detail, midnight)
    expect(replaced.input?.items).toHaveLength(1)
    expect(replaced.input?.items[0]).not.toHaveProperty('id')
  })

  it('类型改名时显示当前名称，新行及其他原行均不能选用停用类型', () => {
    const currentTypes = [enabled, { ...disabled, name: '旅馆' }]
    expect(typeChoices(currentTypes)).toEqual([{ value: enabled.id, label: '交通' }])
    expect(typeChoices(currentTypes, disabled)).toContainEqual({
      value: disabled.id,
      label: '旅馆（已停用）',
    })
    const otherDetail = { ...detail, items: [{ ...detail.items[0], expenseType: enabled }] }
    for (const id of [undefined, 'old']) {
      const result = prepareDraft(
        { ...form, items: [{ ...row, id, expenseTypeId: disabled.id }] },
        currentTypes,
        otherDetail,
        midnight,
      )
      expect(result.issues?.[0].name).toEqual(['items', 0, 'expenseTypeId'])
    }
  })

  it('后端指向分的错误定位到对应金额输入框，明细 ID 错误带行号', () => {
    expect(
      serverFormIssues([
        { path: ['items', 1, 'amountCents'], message: '金额越界' },
        { path: ['items', 1, 'id'], message: '明细已移除' },
        { path: ['items', 2, 'id'], message: '明细重复' },
        { path: ['reason'], message: '事由不能为空' },
      ]),
    ).toEqual([
      { name: ['items', 1, 'amountYuan'], errors: ['金额越界'] },
      { name: ['items'], errors: ['第 2 条明细：明细已移除', '第 3 条明细：明细重复'] },
      { name: ['reason'], errors: ['事由不能为空'] },
    ])
  })
})
