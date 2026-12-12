import type { Repository } from 'typeorm'
import type { DepartmentEntity } from '@/modules/organization/department.entity.js'

// 部门名称没有唯一约束。如果每次都生成新 ID，重复运行就会插入同名部门。
// 固定主键后，即使部门改了名，也能通过 ID 认出它。
const departments = [
  { id: '019aaf98-f000-7000-8000-000000000101', name: '研发部' },
  { id: '019aaf98-f000-7000-8000-000000000102', name: '市场部' },
  { id: '019aaf98-f000-7000-8000-000000000103', name: '财务部' },
  { id: '019aaf98-f000-7000-8000-000000000104', name: '行政部' },
]

// 由调用方传入 Repository，测试时就能用同一套写入逻辑操作事务内的临时表。
export async function seedDepartments(repository: Repository<DepartmentEntity>) {
  // orIgnore() 生成 ON CONFLICT DO NOTHING。批量插入时，已有的 ID 会被跳过，
  // 其余部门仍会写入，用户改过的名称也会保留。
  await repository.createQueryBuilder().insert().values(departments).orIgnore().execute()
}
