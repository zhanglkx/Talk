import type { DepartmentEntity } from '@/modules/organization/department.entity.js'

// 部门名称可能被修改，员工初始化时按固定 ID 关联部门，不依赖名称或数组顺序。
export const demoDepartments = {
  engineering: { id: '019aaf98-f000-7000-8000-000000000101', name: '研发部' },
  marketing: { id: '019aaf98-f000-7000-8000-000000000102', name: '市场部' },
  finance: { id: '019aaf98-f000-7000-8000-000000000103', name: '财务部' },
  administration: { id: '019aaf98-f000-7000-8000-000000000104', name: '行政部' },
} as const satisfies Record<string, Pick<DepartmentEntity, 'id' | 'name'>>
