import { randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { configureApp } from '@/configure-app.js'
import { ExpenseReportsService } from '@/modules/expense-reports/expense-reports.service.js'
import { ExpenseTypesService } from '@/modules/expense-types/expense-types.service.js'
import { apiWithoutDatabase, requestAs } from './support/http.js'

describe('全局登录守卫与草稿身份', () => {
  const reports = '/api/v1/expense-reports'
  const types = '/api/v1/expense-types'
  const listReports = vi.fn(() => ({ items: [], total: 0, page: 1, pageSize: 10 }))
  const listTypes = vi.fn(() => [])
  let app: INestApplication<App>
  let jwt: JwtService

  beforeAll(async () => {
    const builder = await apiWithoutDatabase()
    const moduleRef = await builder
      .overrideProvider(ExpenseReportsService)
      .useValue({ findAll: listReports })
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
      const token = await jwt.signAsync({ sub: randomUUIDv7() }, { expiresIn: -1 })
      login.set('Authorization', `Bearer ${token}`)
    }
    const response = await login.send({ uid: randomUUIDv7() }).expect(400)
    expect(response.body.fieldErrors).toContainEqual(
      expect.objectContaining({ path: ['password'] }),
    )
  })

  it.each([reports, types])('匿名访问 %s 返回 401，不进入业务层', async (path) => {
    await request(app.getHttpServer()).get(path).expect(401)
    expect(listReports).not.toHaveBeenCalled()
    expect(listTypes).not.toHaveBeenCalled()
  })

  it('已过期的凭证返回 401，不查询草稿', async () => {
    const token = await jwt.signAsync({ sub: randomUUIDv7() }, { expiresIn: -1 })
    await request(app.getHttpServer())
      .get(reports)
      .set('Authorization', `Bearer ${token}`)
      .expect(401)
    expect(listReports).not.toHaveBeenCalled()
  })

  it.each(['甲', '乙'])('员工%s的凭证让草稿列表收到本人的主键', async () => {
    const employeeId = randomUUIDv7()
    await requestAs(app, employeeId).get(reports).expect(200)
    expect(listReports).toHaveBeenCalledExactlyOnceWith(employeeId, { page: 1, pageSize: 10 })
  })
})
