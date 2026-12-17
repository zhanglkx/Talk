import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Logger, UnauthorizedException, type INestApplication } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { getDataSourceToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource } from 'typeorm'
import { hashPassword } from '@/common/security/password-hash.js'
import { configureApp } from '@/configure-app.js'
import { configureOpenApi } from '@/configure-openapi.js'
import { AuthModule } from '@/modules/auth/auth.module.js'
import { AuthService } from '@/modules/auth/auth.service.js'
import { jsonBodyContract } from './support/openapi-contract.js'

describe('登录、刷新与退出接口', () => {
  const path = '/api/v1/auth/login'
  const jwtConfig = {
    secret: randomBytes(32).toString('hex'),
    refreshSecret: randomBytes(32).toString('hex'),
    expiresIn: 137,
  }
  const verifier = new JwtService({ secret: jwtConfig.secret })
  const password = ` ${randomBytes(24).toString('base64url')} `
  const first = {
    uid: randomBytes(12).toString('hex'),
    id: randomUUIDv7(),
    hasChangedInitialPassword: false,
  }
  const second = {
    uid: randomBytes(12).toString('hex'),
    id: randomUUIDv7(),
    hasChangedInitialPassword: true,
  }
  const disabledUid = randomBytes(12).toString('hex')
  let app: INestApplication<App>

  beforeAll(async () => {
    // 只替换数据库，保留 Nest 对登录服务和 JWT 服务的真实装配。
    const passwordHash = await hashPassword(password)
    const employees = [
      { ...first, enabled: true, passwordHash },
      { ...second, enabled: true, passwordHash },
      {
        uid: disabledUid,
        id: randomUUIDv7(),
        enabled: false,
        passwordHash,
        hasChangedInitialPassword: false,
      },
    ]
    const repository = {
      findOne: ({ where }: { where: { uid?: string; id?: string } }) =>
        employees.find((employee) =>
          where.uid !== undefined ? employee.uid === where.uid : employee.id === where.id,
        ) ?? null,
    }
    // 表约束和事务回滚由连库测试验证。接口测试让两次写入走到签发和响应阶段。
    const insert = vi.fn().mockResolvedValue({})
    const manager = { getRepository: () => ({ ...repository, insert }), insert }
    // 保留 forFeature 创建仓库所需的数据源，只替换登录事务，不连接数据库。
    const db = Object.assign(new DataSource({ type: 'postgres', database: 'expense_test' }), {
      transaction: (work: (em: typeof manager) => unknown) => work(manager),
    })
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          skipProcessEnv: true,
          load: [() => ({ jwtConfig })],
        }),
        AuthModule,
      ],
    })
      .useMocker((token) => (token === getDataSourceToken() ? db : undefined))
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
    configureApp(app)
    configureOpenApi(app)
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
  })

  it.each([path, '/api/v1/auth/refresh'])(
    '%s 的 OpenAPI 要求访问凭证和布尔改密状态',
    async (url) => {
      const { body: document } = await request(app.getHttpServer())
        .get('/api/v1/openapi.json')
        .expect(200)
      const response = document.paths[url].post.responses['200']
      const contract = jsonBodyContract(
        response.content['application/json'].schema,
        document.components.schemas,
      )
      const requestId = randomUUIDv7()
      const accepts = (data: unknown) => contract.safeParse({ data, requestId }).success
      const accessToken = randomBytes(24).toString('base64url')
      expect(accepts({ accessToken, hasChangedInitialPassword: false })).toBe(true)
      expect(accepts({ accessToken, hasChangedInitialPassword: true })).toBe(true)
      expect(accepts({ accessToken })).toBe(false)
      expect(accepts({ hasChangedInitialPassword: false })).toBe(false)
      expect(accepts({ accessToken: '', hasChangedInitialPassword: false })).toBe(false)
      expect(accepts({ accessToken, hasChangedInitialPassword: 'false' })).toBe(false)
      expect(
        accepts({ accessToken, hasChangedInitialPassword: true, refreshToken: accessToken }),
      ).toBe(false)
      expect(accepts(accessToken)).toBe(false)
    },
  )

  describe('POST /api/v1/auth/refresh', () => {
    const refreshPath = '/api/v1/auth/refresh'

    afterEach(() => vi.restoreAllMocks())

    function mockRefresh() {
      const previous = randomBytes(24).toString('base64url')
      const next = {
        accessToken: randomBytes(24).toString('base64url'),
        hasChangedInitialPassword: true,
        refreshToken: randomBytes(24).toString('base64url'),
        refreshTokenExpiresAt: new Date(Date.now() + 60_000),
      }
      const refresh = vi.spyOn(app.get(AuthService), 'refreshToken').mockImplementation((token) => {
        if (token !== previous) return Promise.reject(new UnauthorizedException())
        return Promise.resolve(next)
      })
      return { refresh, previous, next }
    }

    it('仅凭 Cookie 续期，响应体只交付新访问凭证和改密状态', async () => {
      const { refresh, previous, next } = mockRefresh()
      const { body: document } = await request(app.getHttpServer())
        .get('/api/v1/openapi.json')
        .expect(200)
      const operation = document.paths[refreshPath].post
      expect(operation.requestBody).toBeUndefined()
      expect(operation.security).toEqual([{ refreshToken: [] }])
      expect(document.components.securitySchemes.refreshToken).toMatchObject({
        in: 'cookie',
        name: 'refresh_token',
      })
      expect(operation.responses['200'].headers['Set-Cookie'].required).toBe(true)
      for (const status of [401, 403, 500]) {
        expect(operation.responses[status]).toHaveProperty([
          'content',
          'application/json',
          'schema',
        ])
      }
      const contract = jsonBodyContract(
        operation.responses['200'].content['application/json'].schema,
        document.components.schemas,
      )
      const response = await request(app.getHttpServer())
        .post(refreshPath)
        .set('Cookie', `theme=light; refresh_token=${previous}`)
        .expect(200)

      expect(refresh.mock.calls.length).toBe(1)
      expect(refresh.mock.calls[0][0] === previous).toBe(true)
      expect(typeof response.body.data).toBe('object')
      expect(Object.keys(response.body.data).sort()).toEqual([
        'accessToken',
        'hasChangedInitialPassword',
      ])
      expect(response.body.data.accessToken === next.accessToken).toBe(true)
      expect(response.body.data.hasChangedInitialPassword).toBe(next.hasChangedInitialPassword)
      expect(response.text.includes(next.refreshToken)).toBe(false)
      const cookies: unknown = response.headers['set-cookie']
      if (!Array.isArray(cookies) || typeof cookies[0] !== 'string') throw new Error('缺少刷新凭证')
      const [pair, ...attributes] = cookies[0].split('; ')
      expect(pair === `refresh_token=${next.refreshToken}`).toBe(true)
      expect(attributes.includes('HttpOnly')).toBe(true)
      expect(attributes.includes('SameSite=Strict')).toBe(true)
      expect(attributes.includes('Path=/api/v1/auth')).toBe(true)
      expect(attributes.includes(`Expires=${next.refreshTokenExpiresAt.toUTCString()}`)).toBe(true)
      expect(contract.safeParse(response.body).success).toBe(true)
    })

    it('缺少 Cookie 时返回 401，不修改 Cookie', async () => {
      const response = await request(app.getHttpServer()).post(refreshPath).expect(401)
      expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
    })

    it('跨来源请求不能使用现有 Cookie 续期', async () => {
      const { previous, refresh } = mockRefresh()
      const response = await request(app.getHttpServer())
        .post(refreshPath)
        .set('Cookie', `refresh_token=${previous}`)
        .set('Origin', 'https://other.example.test')
        .expect(403)
      expect(refresh.mock.calls.length).toBe(0)
      expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
    })

    it('续期服务异常返回 500，不清空或替换原 Cookie', async () => {
      const { previous, refresh } = mockRefresh()
      refresh.mockRejectedValueOnce(new Error('模拟刷新事务提交失败'))
      const response = await request(app.getHttpServer())
        .post(refreshPath)
        .set('Cookie', `refresh_token=${previous}`)
        .expect(500)
      expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
      expect(Object.hasOwn(response.body, 'data')).toBe(false)
      expect(response.text.includes(previous)).toBe(false)
    })

    it('Cookie 中的刷新凭证签名正确但已过期时返回 401，不覆盖 Cookie', async () => {
      const token = await verifier.signAsync(
        { sub: first.id, type: 'refresh', sessionId: randomUUIDv7(), jti: randomUUIDv7() },
        { secret: jwtConfig.refreshSecret, algorithm: 'HS256', expiresIn: -60 },
      )
      // 保留真实验签，区分凭证过期和控制器未读到 Cookie 导致的 401。
      const verify = vi.spyOn(app.get(JwtService), 'verifyAsync')
      const response = await request(app.getHttpServer())
        .post(refreshPath)
        .set('Cookie', `refresh_token=${token}`)
        .expect(401)
      expect(verify.mock.calls.length).toBe(1)
      await expect(verify.mock.results[0].value).rejects.toMatchObject({
        name: 'TokenExpiredError',
      })
      expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
    })

    it('仅在 JSON 中提交刷新凭证不能续期', async () => {
      const { previous, next } = mockRefresh()
      const response = await request(app.getHttpServer())
        .post(refreshPath)
        .send({ refreshToken: previous })
      expect({
        status: response.status,
        tokenInBody: response.text.includes(next.refreshToken),
        setCookie: Object.hasOwn(response.headers, 'set-cookie'),
      }).toEqual({ status: 401, tokenInBody: false, setCookie: false })
    })
  })

  describe('POST /api/v1/auth/logout', () => {
    const logoutPath = '/api/v1/auth/logout'

    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
    })

    it('只用 Cookie 退出，按登录时的范围清除 Cookie，返回符合契约的 null', async () => {
      const server = app.getHttpServer()
      const token = randomBytes(24).toString('base64url')
      const logout = vi.spyOn(app.get(AuthService), 'logout').mockResolvedValue(undefined)
      vi.stubEnv('NODE_ENV', 'production')
      const response = await request(server)
        .post(logoutPath)
        .set('Host', 'app.example.test')
        .set('Origin', 'https://app.example.test')
        .set('Cookie', `theme=light; refresh_token=${token}`)
        .expect(200)

      expect(logout.mock.calls.length).toBe(1)
      expect(logout.mock.calls[0][0] === token).toBe(true)
      expect(response.body.data).toBeNull()
      expect(response.body.requestId).toBe(response.get('X-Request-Id'))
      const cookies: unknown = response.headers['set-cookie']
      if (!Array.isArray(cookies) || typeof cookies[0] !== 'string')
        throw new Error('未清除 Cookie')
      const [pair, ...attributes] = cookies[0].split('; ')
      expect(pair === 'refresh_token=').toBe(true)
      expect(attributes).toEqual(
        expect.arrayContaining([
          'Max-Age=0',
          'Path=/api/v1/auth',
          'HttpOnly',
          'SameSite=Strict',
          'Secure',
        ]),
      )
      expect(attributes.some((attr: string) => attr.startsWith('Domain='))).toBe(false)

      const { body: document } = await request(server).get('/api/v1/openapi.json').expect(200)
      const operation = document.paths[logoutPath].post
      expect(operation.requestBody).toBeUndefined()
      expect(operation.security).toEqual([{ refreshToken: [] }, {}])
      const responses = operation.responses
      expect(responses['200'].headers['Set-Cookie'].required).toBe(true)
      for (const status of [403, 500]) {
        expect(responses[status]).toHaveProperty(['content', 'application/json', 'schema'])
      }
      const contract = jsonBodyContract(responses['200'].content['application/json'].schema)
      expect(contract.safeParse(response.body).success).toBe(true)
      expect(contract.safeParse({ ...response.body, data: 'unexpected' }).success).toBe(false)
    })

    it('没有 Cookie 也清除并返回成功，不用请求体指定的身份撤销会话', async () => {
      const logout = vi.spyOn(app.get(AuthService), 'logout')
      const response = await request(app.getHttpServer())
        .post(logoutPath)
        .send({ sessionId: randomUUIDv7(), employeeId: first.id, refreshToken: randomUUIDv7() })
        .expect(200)
      expect(logout.mock.calls.length).toBe(0)
      expect(response.body.data).toBeNull()
      expect(response.headers['set-cookie']?.[0]?.includes('Max-Age=0')).toBe(true)
    })

    it('跨来源请求不能撤销会话或清除 Cookie', async () => {
      const logout = vi.spyOn(app.get(AuthService), 'logout')
      const response = await request(app.getHttpServer())
        .post(logoutPath)
        .set('Origin', 'https://other.example.test')
        .set('Cookie', `refresh_token=${randomUUIDv7()}`)
        .expect(403)
      expect(logout.mock.calls.length).toBe(0)
      expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
    })

    it('撤销失败时返回 500，保留原 Cookie 供重试', async () => {
      const logout = vi
        .spyOn(app.get(AuthService), 'logout')
        .mockRejectedValue(new Error('提交失败'))
      const response = await request(app.getHttpServer())
        .post(logoutPath)
        .set('Cookie', `refresh_token=${randomUUIDv7()}`)
        .expect(500)
      expect(logout.mock.calls.length).toBe(1)
      expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
    })
  })

  it('生产环境下同源登录下发安全 Cookie，成功响应符合 OpenAPI', async () => {
    const server = app.getHttpServer()
    const { body: document } = await request(server).get('/api/v1/openapi.json').expect(200)
    const responses = document.paths[path].post.responses
    expect(responses['200'].headers['Set-Cookie'].required).toBe(true)
    for (const status of [400, 401, 403, 413, 415, 500]) {
      expect(responses[status]).toHaveProperty(['content', 'application/json', 'schema'])
    }
    const contract = jsonBodyContract(
      responses['200'].content['application/json'].schema,
      document.components.schemas,
    )
    vi.stubEnv('NODE_ENV', 'production')
    try {
      const response = await request(server)
        .post(path)
        .set('Host', 'app.example.test')
        .set('Origin', 'https://app.example.test')
        .send({ uid: first.uid, password })
        .expect(200)
      const cookies: unknown = response.headers['set-cookie']
      if (!Array.isArray(cookies) || typeof cookies[0] !== 'string') throw new Error('缺少刷新凭证')
      const [pair, ...attributes] = cookies[0].split('; ')
      expect(pair.startsWith('refresh_token=')).toBe(true)
      expect(attributes.includes('Secure')).toBe(true)
      expect(attributes.some((attr: string) => attr.startsWith('Domain='))).toBe(false)
      const refreshToken = pair.slice('refresh_token='.length)
      const refresh = await verifier.verifyAsync<{ exp: number }>(refreshToken, {
        secret: jwtConfig.refreshSecret,
        algorithms: ['HS256'],
      })
      expect(attributes.includes(`Expires=${new Date(refresh.exp * 1000).toUTCString()}`)).toBe(
        true,
      )
      expect(response.text.includes(refreshToken)).toBe(false)
      expect(contract.safeParse(response.body).success).toBe(true)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('跨来源登录不能覆盖已登录员工的 Cookie', async () => {
    const response = await request(app.getHttpServer())
      .post(path)
      .set('Origin', 'https://other.example.test')
      .send({ uid: first.uid, password })
      .expect(403)
    expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
  })

  it('拒绝表单编码的登录请求，不下发 Cookie', async () => {
    const response = await request(app.getHttpServer())
      .post(path)
      .type('form')
      .send({ uid: first.uid, password })
      .expect(415)
    expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
  })

  it('登录时由客户端指定 sessionId 返回 400，不发凭证', async () => {
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ uid: first.uid, password, sessionId: randomUUIDv7() })
      .expect(400)

    // 只判断字段是否存在，避免断言失败时打印凭证。
    expect(Object.hasOwn(response.body, 'data')).toBe(false)
    expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
  })

  it('签发凭证异常时，响应和错误日志均不包含密码、哈希或凭证', async () => {
    const token = randomBytes(24).toString('base64url')
    const cause = Object.assign(new Error(password), {
      passwordHash: await hashPassword(password),
      token,
    })
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
    try {
      const sign = vi.spyOn(app.get(JwtService), 'signAsync').mockRejectedValueOnce(cause)
      const response = await request(app.getHttpServer())
        .post(path)
        .send({ uid: first.uid, password })
        .expect(500)
      expect(sign.mock.calls.length).toBeGreaterThan(0)
      const requestId = response.get('X-Request-Id')
      expect(requestId).toMatch(/\S/)
      expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
      // 比较白名单中的完整结构，只输出判断结果，防止回归时测试自身打印敏感信息。
      expect(isDeepStrictEqual(log.mock.calls, [[{ requestId, error: 'internal' }]])).toBe(true)
      expect(
        isDeepStrictEqual(response.body, {
          code: 500,
          message: 'Internal server error',
          requestId,
        }),
      ).toBe(true)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it.each([
    ['员工甲', first],
    ['员工乙', second],
  ] as const)('%s 登录后可独立验签，身份和有效期正确', async (_, employee) => {
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ uid: employee.uid, password })
      .expect(200)

    expect(typeof response.body.data).toBe('object')
    expect(response.body.data.hasChangedInitialPassword).toBe(employee.hasChangedInitialPassword)
    const token: unknown = response.body.data.accessToken
    if (typeof token !== 'string') throw new Error('登录成功响应缺少 JWT')
    const claims = await verifier.verifyAsync<{ sub: string; iat: number; exp: number }>(token)
    expect(claims.sub).toBe(employee.id)
    expect(claims.exp - claims.iat).toBe(jwtConfig.expiresIn)
    // 不在断言失败时输出整个响应或凭证内容。
    for (const text of [response.text, JSON.stringify(claims)]) {
      expect(text.includes(password.trim())).toBe(false)
      expect(text.includes('$argon2')).toBe(false)
    }
  })

  it.each([
    ['密码错误', first.uid, password.trim()],
    ['账号已停用', disabledUid, password],
    ['账号不存在', randomUUIDv7(), password],
  ])('%s 时统一返回 401，不发凭证', async (_, uid, input) => {
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ uid, password: input })
      .expect(401)

    expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
    expect(Object.keys(response.body).sort()).toEqual(['code', 'message', 'requestId'])
    expect(response.body.code).toBe(401)
    expect(response.body.message).toBe('账号或密码错误')
    expect(response.body.requestId).toBe(response.get('X-Request-Id'))
  })
})
