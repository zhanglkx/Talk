import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { UnauthorizedException, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { configureApp } from '@/configure-app.js'
import { AuthService } from '@/modules/auth/auth.service.js'

describe('登录路由与模块注册', () => {
  const path = '/api/v1/auth/login'
  let app: INestApplication<App>

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    readTestDatabaseConnection(process.env)
    // 从应用入口装配，避免测试自行注册模块，掩盖实际服务找不到登录路由的问题。
    const { AppModule } = await import('@/app.module.js')
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication({ logger: false })
    configureApp(app)
    await app.init()
  })

  afterEach(() => vi.restoreAllMocks())
  afterAll(async () => {
    await app?.close()
  })

  it('缺少密码时由登录请求体校验返回 400，并标明密码字段', async () => {
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ uid: randomUUIDv7() })
      .expect(400)
    expect(response.body.fieldErrors).toContainEqual(
      expect.objectContaining({ path: ['password'] }),
    )
  })

  it('登录成功返回 200，服务收到去除首尾空白的账号和原始密码', async () => {
    const accessToken = randomBytes(24).toString('base64url')
    const refreshToken = randomBytes(24).toString('base64url')
    const login = vi.spyOn(app.get(AuthService), 'login').mockResolvedValue({
      accessToken,
      hasChangedInitialPassword: false,
      refreshToken,
      refreshTokenExpiresAt: new Date(Date.now() + 7 * 86_400_000),
    })
    const uid = randomUUIDv7()
    const password = ` ${randomBytes(24).toString('base64url')} `
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ uid: ` ${uid} `, password })
      .expect(200)

    expect(login.mock.calls.length).toBe(1)
    // 只比较布尔结果，避免传参顺序出错时把密码打印到失败日志。
    const [receivedUid, receivedPassword] = login.mock.calls[0]
    expect(receivedUid === uid).toBe(true)
    expect(receivedPassword === password).toBe(true)
    expect(response.text.includes(password.trim())).toBe(false)
    expect(response.text.includes(refreshToken)).toBe(false)
    expect(typeof response.body.data).toBe('object')
    expect(Object.keys(response.body.data).sort()).toEqual([
      'accessToken',
      'hasChangedInitialPassword',
    ])
    expect(response.body.data.accessToken === accessToken).toBe(true)
    expect(response.body.data.hasChangedInitialPassword).toBe(false)
    const cookies: unknown = response.headers['set-cookie']
    if (!Array.isArray(cookies)) throw new Error('未下发刷新凭证 Cookie')
    const cookie = cookies.find(
      (value: unknown): value is string =>
        typeof value === 'string' && value.startsWith(`refresh_token=${refreshToken};`),
    )
    const attributes = cookie?.split('; ').slice(1) ?? []
    expect(attributes.includes('HttpOnly')).toBe(true)
    expect(attributes.includes('Path=/api/v1/auth')).toBe(true)
    expect(attributes.includes('SameSite=Strict')).toBe(true)
  })

  it('匿名请求能到达注册的登录服务，并沿用服务的 401 响应', async () => {
    // 这里只验证 Controller 是否转交请求，真实密码比对单独验证。
    const login = vi
      .spyOn(app.get(AuthService), 'login')
      .mockRejectedValue(new UnauthorizedException('账号或密码错误'))
    const password = randomBytes(24).toString('base64url')
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ uid: randomUUIDv7(), password })
      .expect(401)
    expect(login.mock.calls.length).toBe(1)
    expect(response.body.message).toBe('账号或密码错误')
    expect('data' in response.body).toBe(false)
    expect(response.text.includes(password)).toBe(false)
  })
})
