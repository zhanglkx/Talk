import { randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { getRepositoryToken } from '@nestjs/typeorm'
import type { App } from 'supertest/types.js'
import type { Repository } from 'typeorm'
import type { Mock } from 'vitest'
import { configureApp } from '@/configure-app.js'
import { configureOpenApi } from '@/configure-openapi.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'
import { PermissionService } from '@/modules/rbac/permission.service.js'
import { apiWithoutDatabase, requestAs } from './http.js'

// 校验与错误响应测试需要有权的请求。保留登录和权限守卫，只模拟数据库操作。
type RepositoryMocks = Partial<Record<keyof Repository<ExpenseTypeEntity>, Mock>>

export async function expenseTypeApi(repository: RepositoryMocks) {
  const adminId = randomUUIDv7()
  const builder = await apiWithoutDatabase()
  const fixture = await builder
    .overrideProvider(getRepositoryToken(ExpenseTypeEntity))
    .useValue(repository)
    .overrideProvider(PermissionService)
    .useValue({ hasPermission: async (employeeId: string) => employeeId === adminId })
    .compile()
  const app = fixture.createNestApplication<INestApplication<App>>()
  configureApp(app)
  configureOpenApi(app)
  await app.init()
  return { app, admin: requestAs(app, adminId) }
}
