import { randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { configureApp } from '@/configure-app.js'
import { ExpenseReportsService } from '@/modules/expense-reports/expense-reports.service.js'
import { ExpenseTypesService } from '@/modules/expense-types/expense-types.service.js'
import { accessClaims, apiWithoutDatabase, requestAs } from './support/http.js'

describe('全局登录守卫与草稿身份', () => {
  const reports = '/api/v1/expense-reports'
  const types = '/api/v1/expense-types'
  const health = '/api/v1/health'
  const listReports = vi.fn(() => ({ items: [], total: 0, page: 1, pageSize: 10 }))
  const createReport = vi.fn()
  const listTypes = vi.fn(() => [])
  let app: INestApplication<App>
  let jwt: JwtService

  beforeAll(async () => {
    const builder = await apiWithoutDatabase()
    const moduleRef = await builder
      .overrideProvider(ExpenseReportsService)
      .useValue({ findAll: listReports, create: createReport })
      .overrideProvider(ExpenseTypesService)
      .useValue({ findAll: listTypes })
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
    configureApp(app)
    await app.init()
    jwt = app.get(JwtService)
  })

  beforeEach(() => vi.clearAllMocks())
  afterAll(async () => {
    vi.unstubAllEnvs()
    await app?.close()
  })

  it.each([
    ['未带凭证', false],
    ['凭证已过期', true],
  ] as const)('%s 时登录仍能进入参数校验，缺少密码返回 400', async (_, expired) => {
    const login = request(app.getHttpServer()).post('/api/v1/auth/login')
    if (expired) {
      const token = await jwt.signAsync(accessClaims(randomUUIDv7()), { expiresIn: -1 })
      login.set('Authorization', `Bearer ${token}`)
    }
    const response = await login.send({ uid: randomUUIDv7() }).expect(400)
    expect(response.body.fieldErrors).toContainEqual(
      expect.objectContaining({ path: ['password'] }),
    )
  })

  it.each([reports, types, health])('匿名访问 %s 返回 401，不进入业务层', async (path) => {
    const response = await request(app.getHttpServer()).get(path).expect(401)
    expect(response.body).toStrictEqual({
      code: 401,
      message: '请重新登录',
      requestId: response.get('X-Request-Id'),
    })
    expect(listReports).not.toHaveBeenCalled()
    expect(listTypes).not.toHaveBeenCalled()
  })

  it('顶栏带无效凭证时返回 401，重新登录后能读到健康状态', async () => {
    const rejected = await request(app.getHttpServer())
      .get(health)
      .set('Authorization', `Bearer ${randomUUIDv7()}`)
      .expect(401)
    expect(rejected.body).toStrictEqual({
      code: 401,
      message: '请重新登录',
      requestId: rejected.get('X-Request-Id'),
    })
    const response = await requestAs(app, randomUUIDv7()).get(health).expect(200)
    expect(response.body).toStrictEqual({
      data: { status: 'ok' },
      requestId: response.get('X-Request-Id'),
    })
  })

  it('已过期的凭证返回 401，不查询草稿', async () => {
    const token = await jwt.signAsync(accessClaims(randomUUIDv7()), { expiresIn: -1 })
    await request(app.getHttpServer())
      .get(reports)
      .set('Authorization', `Bearer ${token}`)
      .expect(401)
    expect(listReports).not.toHaveBeenCalled()
  })

  it('过期凭证在新增草稿前被守卫拒绝，响应符合 Web 允许重试的条件', async () => {
    const token = await jwt.signAsync(accessClaims(randomUUIDv7()), { expiresIn: -1 })
    const response = await request(app.getHttpServer())
      .post(reports)
      .set('Authorization', `Bearer ${token}`)
      .send({
        reason: '交通',
        items: [{ expenseTypeId: randomUUIDv7(), amountCents: 100, incurredOn: '2026-12-17' }],
      })
      .expect(401)
    expect(response.get('X-Request-Id')).toBeTruthy()
    expect(response.body).toStrictEqual({
      code: 401,
      message: '请重新登录',
      requestId: response.get('X-Request-Id'),
    })
    expect(createReport).not.toHaveBeenCalled()
  })

  it.each(['甲', '乙'])('员工%s的凭证让草稿列表收到本人的主键', async () => {
    const employeeId = randomUUIDv7()
    await requestAs(app, employeeId).get(reports).expect(200)
    expect(listReports).toHaveBeenCalledExactlyOnceWith(employeeId, { page: 1, pageSize: 10 })
  })
})
