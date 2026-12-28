import type { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'
import { trimmedText } from '@/common/validation/text.js'

export const createDepartmentSchema = requestBody({
  name: trimmedText(1, 100, '名称').describe('去除首尾空白后为 1～100 个 Unicode 码点'),
})

export type CreateDepartmentDto = z.infer<typeof createDepartmentSchema>
