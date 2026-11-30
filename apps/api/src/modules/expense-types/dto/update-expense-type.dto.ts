import type { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'
import { trimmedText } from '@/common/validation/text.js'

// 修改报销类型的请求体：只能改名称和说明，传了哪个改哪个。启用、停用走单独的接口。
// 两项都没传的请求什么也改不了，多半是调用方写错了，直接拒绝
export const updateExpenseTypeSchema = requestBody({
  name: trimmedText(1, 20, '名称').optional(),
  description: trimmedText(0, 100, '说明').optional(),
}).refine((dto) => dto.name !== undefined || dto.description !== undefined, {
  error: '至少修改名称或说明中的一项',
})

export type UpdateExpenseTypeDto = z.infer<typeof updateExpenseTypeSchema>
