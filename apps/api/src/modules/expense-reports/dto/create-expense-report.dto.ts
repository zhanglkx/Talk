import { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'
import { codePointLength, databaseText, trimmedText } from '@/common/validation/text.js'

export const expenseReportReasonSchema = trimmedText(1, 50, '事由').describe(
  '去首尾空白后为 1～50 个 Unicode 码点',
)

export const expenseReportItemFields = {
  expenseTypeId: z.uuid({ error: '报销类型 ID 需为 UUID' }),
  amountCents: z
    .int({ error: '金额需为整数分' })
    .min(1, { error: '金额至少为 1 分' })
    .max(5_000_000, { error: '金额最多为 5,000,000 分' }),
  incurredOn: z
    .string({ error: '费用日期需为文本' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: '费用日期格式需为 YYYY-MM-DD' })
    .meta({ format: 'date', description: '按北京时间计算，从保存当日往前 90 天到当日，含两端' }),
  // 明细说明保留原文，首尾空白也计入长度。
  description: databaseText('说明')
    .refine((value) => codePointLength(value) <= 100, { error: '说明最多 100 字' })
    .default('')
    .meta({ maxLength: 100, description: '最多 100 个 Unicode 码点，允许空字符串' }),
}

// 新建请求只接收员工可填写的字段。严格校验还会拒绝客户端传来的明细 ID、申请人和总额。
const expenseReportItemSchema = requestBody(expenseReportItemFields)

export const createExpenseReportSchema = requestBody({
  reason: expenseReportReasonSchema,
  items: z
    .array(expenseReportItemSchema, { error: '明细需为数组' })
    .min(1, { error: '至少填写 1 条明细' })
    .max(20, { error: '最多填写 20 条明细' }),
})

// DTO 是通过校验后交给 Service 的数据。由 schema 推导类型，省略的说明此时已补为空字符串。
export type CreateExpenseReportDto = z.infer<typeof createExpenseReportSchema>
