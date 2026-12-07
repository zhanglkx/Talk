import { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'
import { expenseReportItemFields } from '@/modules/expense-reports/dto/create-expense-report.dto.js'
import { trimmedText } from '@/common/validation/text.js'

export const updateExpenseReportItemSchema = requestBody({
  ...expenseReportItemFields,
  id: z.uuid({ error: '明细 ID 需为 UUID' }).optional(),
})

export const updateExpenseReportSchema = requestBody({
  items: z
    .array(updateExpenseReportItemSchema, { error: '明细需为数组' })
    .min(1, { error: '至少填写 1 条明细' })
    .max(20, { error: '最多填写 20 条明细' }),
  reason: trimmedText(1, 50, '事由'),
})

export type UpdateExpenseReportItemDto = z.infer<typeof updateExpenseReportItemSchema>
export type UpdateExpenseReportDto = z.infer<typeof updateExpenseReportSchema>
