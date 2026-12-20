import { In, type EntityManager } from 'typeorm'
import { demoEmployees } from '@/database/seed-data.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { EmployeeRoleEntity } from '@/modules/rbac/employee-role.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'

export async function seedEmployeeRoles(manager: EntityManager) {
  const role = await manager.getRepository(RoleEntity).findOne({
    select: { id: true },
    where: { code: 'EMPLOYEE', enabled: true },
    lock: { mode: 'pessimistic_read' },
  })
  if (!role) throw new Error('EMPLOYEE 角色不存在或已停用')

  // 名单决定处理范围，数据库决定当前是否启用。已有员工也可能缺少基础角色。
  const ids = Object.values(demoEmployees).map(({ id }) => id)
  const employees = await manager.getRepository(EmployeeEntity).find({
    select: { id: true },
    where: { id: In(ids), enabled: true },
    lock: { mode: 'pessimistic_read' },
  })
  if (employees.length === 0) return

  // 联合主键只跳过已分配的组合，保留员工的其他角色。
  await manager
    .getRepository(EmployeeRoleEntity)
    .createQueryBuilder()
    .insert()
    .values(employees.map(({ id }) => ({ employeeId: id, roleId: role.id })))
    .orIgnore()
    .execute()
}
