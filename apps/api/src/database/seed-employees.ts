import type { Repository } from 'typeorm'
import { demoEmployees } from '@/database/seed-data.js'
import type { EmployeeEntity } from '@/modules/organization/employee.entity.js'

// 由调用方传入 Repository，测试时就能用同一套写入逻辑操作事务内的临时表。
export async function seedEmployees(repository: Repository<EmployeeEntity>) {
  const employees = Object.values(demoEmployees)

  // orIgnore() 生成 ON CONFLICT DO NOTHING。批量插入时，已有的 ID 会被跳过，
  // 其余部门仍会写入，用户改过的名称也会保留。
  await repository.createQueryBuilder().insert().values(employees).orIgnore().execute()
}
