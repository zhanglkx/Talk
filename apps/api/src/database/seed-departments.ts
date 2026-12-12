import type { Repository } from 'typeorm'
import { demoDepartments } from '@/database/seed-data.js'
import type { DepartmentEntity } from '@/modules/organization/department.entity.js'

// 由调用方传入 Repository，测试时就能用同一套写入逻辑操作事务内的临时表。
export async function seedDepartments(repository: Repository<DepartmentEntity>) {
  const departments = Object.values(demoDepartments)

  // orIgnore() 生成 ON CONFLICT DO NOTHING。批量插入时，已有的 ID 会被跳过，
  // 其余部门仍会写入，用户改过的名称也会保留。
  await repository.createQueryBuilder().insert().values(departments).orIgnore().execute()
}
