import { randomUUIDv7 } from 'node:crypto'
import { In, type DataSource } from 'typeorm'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { requestAs } from './http.js'

// 草稿集成测试继续使用真实守卫。每套测试仅创建和清理自己随机生成的部门、员工和会话。
export function draftApplicants(...employeeIds: string[]) {
  const departmentId = randomUUIDv7()
  const sessions = employeeIds.map((employeeId) => ({ employeeId, id: randomUUIDv7() }))

  return {
    async insert(db: DataSource) {
      await db.transaction(async (manager) => {
        await manager.insert(DepartmentEntity, { id: departmentId, name: `测试部-${departmentId}` })
        await manager.insert(
          EmployeeEntity,
          employeeIds.map((id) => ({
            id,
            uid: randomUUIDv7(),
            departmentId,
            userName: '草稿申请人',
            passwordHash: 'test-hash',
            hasChangedInitialPassword: true,
          })),
        )
        await manager.insert(
          AuthSessionEntity,
          sessions.map((session) => ({ ...session, expiresAt: new Date(Date.now() + 900_000) })),
        )
      })
    },
    async remove(db: DataSource) {
      await db.transaction(async (manager) => {
        await manager.delete(AuthSessionEntity, { id: In(sessions.map(({ id }) => id)) })
        await manager.delete(EmployeeEntity, { departmentId })
        await manager.delete(DepartmentEntity, departmentId)
      })
    },
    requestAs(app: Parameters<typeof requestAs>[0], employeeId: string) {
      const session = sessions.find((item) => item.employeeId === employeeId)
      if (!session) throw new Error('申请人缺少测试会话')
      return requestAs(app, employeeId, session.id)
    },
  }
}
