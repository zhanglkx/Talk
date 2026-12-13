import { In, type Repository } from 'typeorm'
import { hashPassword } from '@/common/security/password-hash.js'
import { demoEmployees } from '@/database/seed-data.js'
import type { EmployeeEntity } from '@/modules/organization/employee.entity.js'

// 由调用方传入 Repository，测试时就能用同一套写入逻辑操作事务内的临时表。
export async function seedEmployees(repository: Repository<EmployeeEntity>, password: string) {
  const employees = Object.values(demoEmployees)

  const ids = employees.map((item) => item.id)
  const uids = employees.map((item) => item.uid)
  const existingEmployees = await repository.findBy([{ id: In(ids) }, { uid: In(uids) }])

  // 写入前先核对整批员工，避免把只匹配 ID 或登录账号的冲突当成正常重跑。
  const newEmployees = employees.filter(({ id, uid }, index) => {
    const existing = existingEmployees.find((row) => row.id === id || row.uid === uid)
    if (!existing) return true
    if (existing.id === id && existing.uid === uid) return false

    throw new Error(`第 ${index + 1} 位演示员工身份冲突，ID 与登录账号不匹配`)
  })

  if (newEmployees.length === 0) return

  // 每位员工单独生成哈希，逐个等待可以避免同时启动整批哈希计算。
  const employeesToInsert = []
  for (const employee of newEmployees) {
    const passwordHash = await hashPassword(password)
    employeesToInsert.push({ ...employee, passwordHash })
  }

  await repository.createQueryBuilder().insert().values(employeesToInsert).execute()
}
