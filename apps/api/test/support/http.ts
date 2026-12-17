import { randomBytes, randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { getDataSourceToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource } from 'typeorm'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

// 离线测试只模拟守卫的两种查库操作。没有为请求登记的员工和会话仍会查不到。
export function guardDataSource() {
  const db = new DataSource({ type: 'postgres', database: 'expense_test' })
  type Employee = Pick<EmployeeEntity, 'id' | 'enabled' | 'hasChangedInitialPassword'>
  type Session = Pick<AuthSessionEntity, 'id' | 'employeeId' | 'revokedAt' | 'expiresAt'>
  const sessions = new Map<string, Session>()
  const employees = new Map<string, Employee>()
  type Lookup = {
    where: { id: string; employeeId?: string }
    select?: Record<string, boolean | Record<string, boolean>>
    relations?: { employee?: boolean }
  }
  // 遵循守卫的字段选择，避免模拟仓库补回 SQL 未查询的员工主键。
  function selected(row: object | undefined, fields: Lookup['select']) {
    if (!row) return null
    if (!fields) return row
    return Object.fromEntries(Object.entries(row).filter(([key]) => fields[key]))
  }
  Object.assign(db.getRepository(EmployeeEntity), {
    findOne: async ({ where, select }: Lookup) => selected(employees.get(where.id), select),
  })
  Object.assign(db.getRepository(AuthSessionEntity), {
    findOne: async ({ where, select, relations }: Lookup) => {
      const session = sessions.get(where.id)
      if (!session || (where.employeeId && session.employeeId !== where.employeeId)) return null
      const result = selected(session, select)
      if (!relations?.employee) return result
      const fields = typeof select?.employee === 'object' ? select.employee : undefined
      return { ...result, employee: selected(employees.get(session.employeeId), fields) }
    },
  })
  return Object.assign(db, {
    registerSession(
      { sub, sessionId }: { sub: string; sessionId: string },
      {
        enabled = true,
        hasChangedInitialPassword = true,
        revokedAt = null,
        expiresAt = new Date(Date.now() + 60_000),
      }: Partial<
        Pick<Employee, 'enabled' | 'hasChangedInitialPassword'> &
          Pick<Session, 'revokedAt' | 'expiresAt'>
      > = {},
    ) {
      employees.set(sub, { id: sub, enabled, hasChangedInitialPassword })
      sessions.set(sessionId, { id: sessionId, employeeId: sub, revokedAt, expiresAt })
    },
  })
}

// 走 AppModule 的实际路由和全局守卫，数据源不初始化。调用方在 afterAll 恢复环境变量。
export async function apiWithoutDatabase() {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'))
  vi.stubEnv('JWT_REFRESH_SECRET', randomBytes(32).toString('hex'))
  vi.stubEnv('JWT_EXPIRES_IN', '137')
  vi.stubEnv('TEST_DATABASE_URL', 'postgresql://127.0.0.1/expense_test')
  const { AppModule } = await import('@/app.module.js')
  return Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(getDataSourceToken())
    .useValue(guardDataSource())
}

export function accessClaims(employeeId: string, sessionId: string = randomUUIDv7()) {
  return { sub: employeeId, type: 'access', sessionId, jti: randomUUIDv7() }
}

// 每个请求用自己的凭证，避免测试通过共享变量切换申请人。
export function requestAs(
  app: INestApplication<App> | undefined,
  employeeId: string,
  sessionId?: string,
) {
  if (!app) throw new Error('测试 API 尚未启动')
  const claims = accessClaims(employeeId, sessionId)
  if (sessionId === undefined) {
    const db = app.get<ReturnType<typeof guardDataSource>>(DataSource)
    db.registerSession(claims)
  }
  const token = app.get(JwtService).sign(claims)
  return request.agent(app.getHttpServer()).set('Authorization', `Bearer ${token}`)
}
