import { z } from 'zod'
import { trimmedText } from '@/common/validation/text.js'

// 修改报销类型的请求体：只能改名称和说明，传了哪个改哪个。启用、停用走单独的接口
export const updateExpenseTypeSchema = z.strictObject({
  name: trimmedText(1, 20, '名称').optional(),
  description: trimmedText(0, 100, '说明').optional(),
})

export type UpdateExpenseTypeDto = z.infer<typeof updateExpenseTypeSchema>
