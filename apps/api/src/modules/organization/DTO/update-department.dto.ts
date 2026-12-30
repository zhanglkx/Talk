import type { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'
import { trimmedText } from '@/common/validation/text.js'
import { createDepartmentSchema } from '@/modules/organization/DTO/create-department.dto.js'

// 只有改名需要核对打开表单时的原名称，新增部门仍只提交名称。
export const updateDepartmentSchema = requestBody({
  oldName: trimmedText(1, 100, '原名称').describe('打开编辑表单时的部门名称，用于检查是否已被修改'),
  name: createDepartmentSchema.shape.name,
})

export type UpdateDepartmentDto = z.infer<typeof updateDepartmentSchema>
