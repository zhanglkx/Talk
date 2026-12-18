import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { ConflictException, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource } from 'typeorm'
import { configureApp } from '@/configure-app.js'
import { configureOpenApi } from '@/configure-openapi.js'
import { AuthService } from '@/modules/auth/auth.service.js'
import {
  accessClaims,
  apiWithoutDatabase,
  type guardDataSource,
  requestAs,
} from './support/http.js'
import { jsonBodyContract } from './support/openapi-contract.js'

describe('POST /api/v1/auth/changePassword', () => {
  const path = '/api/v1/auth/changePassword'
  const input = {
    oldPassword: ` ${randomBytes(12).toString('hex')} `,
    newPassword: `Aa1!${randomBytes(12).toString('hex')}`,
  }
  const issued = {
    accessToken: randomUUIDv7(),
    hasChangedInitialPassword: true,
    refreshToken: randomUUIDv7(),
    refreshTokenExpiresAt: new Date(Date.now() + 60_000),
  }
  const changePassword = vi.fn<AuthService['changePassword']>()
  let app: INestApplication<App>

  beforeAll(async () => {
    const builder = await apiWithoutDatabase()
    const moduleRef = await builder
      .overrideProvider(AuthService)
      .useValue({ changePassword })
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
    configureApp(app)
    configureOpenApi(app)
    await app.init()
  })

  beforeEach(() => {
    changePassword.mockReset().mockResolvedValue(issued)
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await app?.close()
  })

  it('待改密员工仅带访问凭证即可提交，服务收到守卫确认的会话和员工', async () => {
    const claims = accessClaims(randomUUIDv7())
    const db = app.get<ReturnType<typeof guardDataSource>>(DataSource)
    db.registerSession(claims, { hasChangedInitialPassword: false })
    const response = await requestAs(app, claims.sub, claims.sessionId).post(path).send(input)
    expect([response.status, response.body.code, changePassword.mock.calls.length]).toEqual([
      200,
      undefined,
      1,
    ])
    // 只比较结果，避免失败时把密码写入日志。
    expect(
      isDeepStrictEqual(changePassword.mock.calls[0], [
        claims.sessionId,
        claims.sub,
        input.oldPassword,
        input.newPassword,
      ]),
    ).toBe(true)
  })

  it('服务成功后仅通过 HttpOnly Cookie 下发刷新凭证，正文只含访问凭证和改密状态', async () => {
    // 单独检查守卫放行后的输出，避免待改密请求被拦截时掩盖响应错误。
    const response = await requestAs(app, randomUUIDv7()).post(path).send(input).expect(200)
    const header: unknown = response.headers['set-cookie']
    const cookies = Array.isArray(header) ? header : []
    const [pair, ...attributes] = (typeof cookies[0] === 'string' ? cookies[0] : '').split('; ')
    expect({
      fields: Object.keys(response.body.data).sort(),
      refreshInBody: response.text.includes(issued.refreshToken),
      cookieCount: cookies.length,
      hasNewCookie: pair === `refresh_token=${issued.refreshToken}`,
    }).toEqual({
      fields: ['accessToken', 'hasChangedInitialPassword'],
      refreshInBody: false,
      cookieCount: 1,
      hasNewCookie: true,
    })
    expect(response.body.data.accessToken === issued.accessToken).toBe(true)
    expect(response.body.data.hasChangedInitialPassword).toBe(true)
    expect(attributes).toEqual(
      expect.arrayContaining([
        'HttpOnly',
        'SameSite=Strict',
        'Path=/api/v1/auth',
        `Expires=${issued.refreshTokenExpiresAt.toUTCString()}`,
      ]),
    )
  })

  it('仅有刷新 Cookie 时拒绝改密', async () => {
    const response = await request(app.getHttpServer())
      .post(path)
      .set('Cookie', `refresh_token=${randomUUIDv7()}`)
      .send(input)
      .expect(401)
    expect(changePassword.mock.calls.length).toBe(0)
    expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
  })

  it('请求体不能指定员工和会话', async () => {
    const response = await requestAs(app, randomUUIDv7())
      .post(path)
      .send({ ...input, employeeId: randomUUIDv7(), sessionId: randomUUIDv7() })
      .expect(400)
    expect(changePassword.mock.calls.length).toBe(0)
    expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
  })

  it('跨来源请求不进入改密服务', async () => {
    const response = await requestAs(app, randomUUIDv7())
      .post(path)
      .set('Origin', 'https://other.example.test')
      .send(input)
      .expect(403)
    expect(response.body.message).toBe('请求来源不受信任')
    expect(changePassword.mock.calls.length).toBe(0)
    expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
  })

  it.each([
    [409, new ConflictException('已经完成首次改密')],
    [500, new Error('模拟改密事务提交失败')],
  ] as const)('服务返回 %i 时不下发新凭证，也不清除旧 Cookie', async (status, error) => {
    changePassword.mockRejectedValueOnce(error)
    const response = await requestAs(app, randomUUIDv7())
      .post(path)
      .set('Cookie', `refresh_token=${randomUUIDv7()}`)
      .send(input)
      .expect(status)
    expect(changePassword.mock.calls.length).toBe(1)
    expect(Object.hasOwn(response.body, 'data')).toBe(false)
    expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
  })

  it('OpenAPI 只接收原密码和新密码，两项均为必填的只写字段', async () => {
    const { body: document } = await request(app.getHttpServer())
      .get('/api/v1/openapi.json')
      .expect(200)
    const { requestBody } = document.paths[path].post
    expect(requestBody.required).toBe(true)
    const schema = requestBody.content['application/json'].schema
    expect(schema.additionalProperties).toBe(false)
    expect(Object.keys(schema.properties).sort()).toEqual(['newPassword', 'oldPassword'])
    expect(schema.required.toSorted()).toEqual(['newPassword', 'oldPassword'])
    const password = { type: 'string', format: 'password', writeOnly: true }
    expect(schema.properties.oldPassword).toMatchObject({ ...password, minLength: 1 })
    expect(schema.properties.newPassword).toMatchObject({
      ...password,
      minLength: 8,
      maxLength: 32,
    })
  })

  it('OpenAPI 声明访问凭证、响应正文、刷新 Cookie 和失败响应', async () => {
    const { body: document } = await request(app.getHttpServer())
      .get('/api/v1/openapi.json')
      .expect(200)
    const { security, responses } = document.paths[path].post
    const schemes = document.components.securitySchemes
    const bearer = Object.keys(schemes).find((key) => schemes[key].scheme === 'bearer')
    const missingSchemas = [200, 400, 401, 403, 409, 413, 500].filter(
      (status) => !responses[status]?.content?.['application/json']?.schema,
    )
    expect({
      requiresBearer:
        !!bearer && isDeepStrictEqual(security ?? document.security, [{ [bearer]: [] }]),
      setsCookie: responses['200']?.headers?.['Set-Cookie']?.required === true,
      missingSchemas,
    }).toEqual({ requiresBearer: true, setsCookie: true, missingSchemas: [] })
    const schema = responses['200'].content['application/json'].schema
    const contract = jsonBodyContract(schema, document.components.schemas)
    const response = await requestAs(app, randomUUIDv7()).post(path).send(input).expect(200)
    expect(contract.safeParse(response.body).success).toBe(true)
    expect(contract.safeParse({ ...response.body, data: issued }).success).toBe(false)
    const pending = { ...response.body.data, hasChangedInitialPassword: false }
    expect(contract.safeParse({ ...response.body, data: pending }).success).toBe(false)
    expect(response.body.requestId).toBe(response.get('X-Request-Id'))
    const invalid = await requestAs(app, randomUUIDv7())
      .post(path)
      .send({ ...input, oldPassword: input.newPassword })
      .expect(400)
    const errors = jsonBodyContract(
      responses['400'].content['application/json'].schema,
      document.components.schemas,
    )
    expect(errors.safeParse(invalid.body).success).toBe(true)
    expect(invalid.body.fieldErrors).toContainEqual({
      path: ['newPassword'],
      message: '新旧密码不能相同',
    })
  })
})
