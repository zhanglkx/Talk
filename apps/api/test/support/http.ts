import { randomBytes, randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { getDataSourceToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource } from 'typeorm'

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
    .useValue(new DataSource({ type: 'postgres', database: 'expense_test' }))
}

export function accessClaims(employeeId: string) {
  return { sub: employeeId, type: 'access', sessionId: randomUUIDv7(), jti: randomUUIDv7() }
}

// 每个请求用自己的凭证，避免测试通过共享变量切换申请人。
export function requestAs(app: INestApplication<App> | undefined, employeeId: string) {
  if (!app) throw new Error('测试 API 尚未启动')
  const token = app.get(JwtService).sign(accessClaims(employeeId))
  return request.agent(app.getHttpServer()).set('Authorization', `Bearer ${token}`)
}
