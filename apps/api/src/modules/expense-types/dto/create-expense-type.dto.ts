import type { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'
import { trimmedText } from '@/common/validation/text.js'

// 新增报销类型的请求体：名称必填，说明可选；未知字段直接拒绝
export const createExpenseTypeSchema = requestBody({
  name: trimmedText(1, 20, '名称').describe('去除首尾空白后为 1～20 个 Unicode 码点'),
  description: trimmedText(0, 100, '说明')
    .optional()
    .describe('去除首尾空白后最多 100 个 Unicode 码点，省略时保存为空字符串'),
})

export type CreateExpenseTypeDto = z.infer<typeof createExpenseTypeSchema>
