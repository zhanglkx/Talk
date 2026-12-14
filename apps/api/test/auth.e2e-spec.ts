import { randomBytes, randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { getDataSourceToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { hashPassword } from '@/common/security/password-hash.js'
import { configureApp } from '@/configure-app.js'
import { AuthModule } from '@/modules/auth/auth.module.js'

describe('登录接口签发短期 JWT', () => {
  const path = '/api/v1/auth/login'
  const jwtConfig = { secret: randomBytes(32).toString('hex'), expiresIn: 137 }
  const verifier = new JwtService({ secret: jwtConfig.secret })
  const password = ` ${randomBytes(24).toString('base64url')} `
  const first = { uid: randomBytes(12).toString('hex'), id: randomUUIDv7() }
  const second = { uid: randomBytes(12).toString('hex'), id: randomUUIDv7() }
  const disabledUid = randomBytes(12).toString('hex')
  let app: INestApplication<App>

  beforeAll(async () => {
    // 只替换数据库，保留 Nest 对登录服务和 JWT 服务的真实装配。
    const passwordHash = await hashPassword(password)
    const employees = new Map([
      [first.uid, { id: first.id, enabled: true, passwordHash }],
      [second.uid, { id: second.id, enabled: true, passwordHash }],
      [disabledUid, { id: randomUUIDv7(), enabled: false, passwordHash }],
    ])
    const repository = {
      findOne: ({ where }: { where: { uid: string } }) => employees.get(where.uid) ?? null,
    }
    const manager = { getRepository: () => repository }
    const db = { transaction: (work: (em: typeof manager) => unknown) => work(manager) }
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
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
  })

  it.each([
    ['员工甲', first],
    ['员工乙', second],
  ] as const)('%s 登录后可独立验签，身份和有效期正确', async (_, employee) => {
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ uid: employee.uid, password })
      .expect(200)

    const token: unknown = response.body.data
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

    expect(Object.keys(response.body).sort()).toEqual(['code', 'message', 'requestId'])
    expect(response.body.code).toBe(401)
    expect(response.body.message).toBe('账号或密码错误')
    expect(response.body.requestId).toBe(response.get('X-Request-Id'))
  })
})
