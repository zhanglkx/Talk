import type { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'
import { trimmedText } from '@/common/validation/text.js'

// 新增报销类型的请求体：名称必填，说明可选；未知字段直接拒绝
export const createExpenseTypeSchema = requestBody({
  name: trimmedText(1, 20, '名称'),
  description: trimmedText(0, 100, '说明').optional(),
})

export type CreateExpenseTypeDto = z.infer<typeof createExpenseTypeSchema>
