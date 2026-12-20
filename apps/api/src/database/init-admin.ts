import type { EntityManager } from 'typeorm'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { EmployeeRoleEntity } from '@/modules/rbac/employee-role.entity.js'
import { RolePermissionEntity } from '@/modules/rbac/role-permission.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'

// 由调用方传入事务内的 manager。正式环境和演示环境都只允许初始化首位管理员。
export async function initAdmin(manager: EntityManager, uid: string) {
  if (!uid?.trim()) throw new Error('请指定首位管理员的登录账号')

  // 两个并发请求可能指定不同员工。先锁同一个角色，再查全系统是否已有管理员。
  const admin = await manager.getRepository(RoleEntity).findOne({
    select: { id: true },
    where: { code: 'ADMIN', enabled: true },
    lock: { mode: 'pessimistic_write' },
  })
  if (!admin) throw new Error('ADMIN 角色不存在或已停用')

  const canAssign = await manager.getRepository(RolePermissionEntity).existsBy({
    roleId: admin.id,
    isRequired: true,
    permission: { code: 'role:assign', enabled: true, isCore: true },
  })
  if (!canAssign) throw new Error('ADMIN 角色缺少有效的 role:assign 必需授权')

  const assignments = manager.getRepository(EmployeeRoleEntity)
  const hasAdmin = await assignments.existsBy({ roleId: admin.id, employee: { enabled: true } })
  // 管理员已交接时，即使最初指定的员工已停用，也不恢复其管理员身份。
  if (hasAdmin) return false

  const employee = await manager.getRepository(EmployeeEntity).findOne({
    select: { id: true },
    where: { uid, enabled: true },
    lock: { mode: 'pessimistic_read' },
  })
  if (!employee) throw new Error('指定的首位管理员不存在或已停用')

  await assignments.insert({ employeeId: employee.id, roleId: admin.id })
  return true
}
