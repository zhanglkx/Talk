import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { UnauthorizedException } from '@nestjs/common'
import { ExecutionContextHost } from '@nestjs/core/internal'
import { JwtService } from '@nestjs/jwt'
import { Test, type TestingModule } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { AuthGuard } from '@/modules/auth/auth.guard.js'
import { SkipPasswordCheck } from '@/modules/auth/SkipPasswordCheck.decorator.js'
import { accessClaims, guardDataSource } from '../support/http.js'

// 模拟没有匿名标记的路由，让守卫能读取控制器和方法上的元数据。
class ProtectedController {
  list(this: void) {}

  @SkipPasswordCheck()
  changePassword(this: void) {}
}

describe('登录守卫', () => {
  const secret = randomBytes(32).toString('hex')
  const signer = new JwtService({ secret, signOptions: { expiresIn: 900 } })
  const verifier = new JwtService({ secret })
  const sub = randomUUIDv7()
  const access = { sub, type: 'access', sessionId: randomUUIDv7(), jti: randomUUIDv7() }
  const token = signer.sign(access)
  const db = guardDataSource()
  let moduleRef: TestingModule
  let guard: AuthGuard

  beforeAll(async () => {
    db.registerSession(access)
    moduleRef = await Test.createTestingModule({
      providers: [
        AuthGuard,
        { provide: JwtService, useValue: verifier },
        { provide: DataSource, useValue: db },
      ],
    }).compile()
    guard = moduleRef.get(AuthGuard)
  })

  afterEach(() => vi.restoreAllMocks())
  afterAll(async () => {
    await moduleRef?.close()
  })

  function createRequest(
    authorization?: string,
    distinct?: string[],
    handler = ProtectedController.prototype.list,
    body: { employeeId?: string; sessionId?: string } = { employeeId: randomUUIDv7() },
  ) {
    const request = {
      headers: { authorization },
      headersDistinct: { authorization: distinct },
      body,
      employeeId: undefined as string | undefined,
      sessionId: undefined as string | undefined,
    }
    const context = new ExecutionContextHost([request], ProtectedController, handler)
    return { request, context }
  }

  it('会话有效但未完成首次改密时，普通业务请求返回 403 和业务码 40301', async () => {
    const claims = accessClaims(randomUUIDv7())
    db.registerSession(claims, { hasChangedInitialPassword: false })
    const { context, request } = createRequest(`Bearer ${signer.sign(claims)}`)
    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 403,
      response: { code: 40301 },
    })
    expect(request.sessionId).toBeUndefined()
  })

  describe('仅跳过首次改密校验的方法', () => {
    const handler = ProtectedController.prototype.changePassword

    it('待改密员工在两台设备同时请求时，各自保留凭证中的会话，忽略请求体里的另一会话', async () => {
      const desktop = accessClaims(randomUUIDv7())
      const phone = accessClaims(desktop.sub)
      db.registerSession(desktop, { hasChangedInitialPassword: false })
      db.registerSession(phone, { hasChangedInitialPassword: false })
      const first = createRequest(`Bearer ${signer.sign(desktop)}`, undefined, handler, {
        sessionId: phone.sessionId,
      })
      const second = createRequest(`Bearer ${signer.sign(phone)}`, undefined, handler, {
        sessionId: desktop.sessionId,
      })

      const results = await Promise.all([
        guard.canActivate(first.context),
        guard.canActivate(second.context),
      ])
      expect(results).toEqual([true, true])
      expect(first.request.employeeId).toBe(desktop.sub)
      expect(second.request.employeeId).toBe(phone.sub)
      expect([first.request.sessionId, second.request.sessionId]).toEqual([
        desktop.sessionId,
        phone.sessionId,
      ])
    })

    it('同一员工的电脑会话有效，已退出的手机不能在请求体里借用电脑会话改密', async () => {
      const desktop = accessClaims(randomUUIDv7())
      const phone = accessClaims(desktop.sub)
      db.registerSession(desktop, { hasChangedInitialPassword: false })
      db.registerSession(phone, { hasChangedInitialPassword: false, revokedAt: new Date() })

      const active = createRequest(`Bearer ${signer.sign(desktop)}`, undefined, handler)
      const revoked = createRequest(`Bearer ${signer.sign(phone)}`, undefined, handler, {
        employeeId: desktop.sub,
        sessionId: desktop.sessionId,
      })

      expect(await guard.canActivate(active.context)).toBe(true)
      await expect(guard.canActivate(revoked.context)).rejects.toBeInstanceOf(UnauthorizedException)
      expect(revoked.request.employeeId).toBeUndefined()
      expect(revoked.request.sessionId).toBeUndefined()
    })

    it.each([
      ['未带访问凭证', undefined],
      ['访问凭证无效', 'Bearer invalid'],
      ['会话不存在', `Bearer ${signer.sign(accessClaims(sub))}`],
    ])('%s 时仍需返回 401', async (_, authorization) => {
      const { context, request } = createRequest(authorization, undefined, handler)
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException)
      expect(request.employeeId).toBeUndefined()
    })

    it.each([
      ['会话已撤销', { revokedAt: new Date() }],
      ['员工已停用', { enabled: false }],
    ] as const)('%s 时仍需返回 401', async (_, state) => {
      const claims = accessClaims(randomUUIDv7())
      db.registerSession(claims, { ...state, hasChangedInitialPassword: false })
      const { context, request } = createRequest(
        `Bearer ${signer.sign(claims)}`,
        undefined,
        handler,
      )
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException)
      expect(request.employeeId).toBeUndefined()
    })
  })

  it('会话到期时间恰好等于当前时间时返回 401', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const claims = accessClaims(randomUUIDv7())
      db.registerSession(claims, { expiresAt: new Date() })
      const { context, request } = createRequest(`Bearer ${signer.sign(claims)}`)
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException)
      expect(request.employeeId).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('两名员工同时访问时，把各自凭证的员工主键和会话写入当前请求', async () => {
    const secondId = randomUUIDv7()
    const first = createRequest(`Bearer ${token}`)
    const secondAccess = {
      sub: secondId,
      type: 'access',
      sessionId: randomUUIDv7(),
      jti: randomUUIDv7(),
    }
    db.registerSession(secondAccess)
    const secondToken = signer.sign(secondAccess)
    const second = createRequest(`bearer ${secondToken}`)
    const results = await Promise.all([
      guard.canActivate(first.context),
      guard.canActivate(second.context),
    ])

    expect(results).toEqual([true, true])
    expect(first.request.employeeId).toBe(sub)
    expect(second.request.employeeId).toBe(secondId)
    expect(first.request.sessionId).toBe(access.sessionId)
    expect(second.request.sessionId).toBe(secondAccess.sessionId)
  })

  it('重复的 Authorization 即使首条有效也返回 401', async () => {
    const header = `Bearer ${token}`
    const { context, request } = createRequest(header, [header, header])
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException)
    expect(request.employeeId).toBeUndefined()
  })

  it('验签服务的非凭证异常交给全局过滤器处理', async () => {
    const failure = new Error('验签服务异常')
    vi.spyOn(verifier, 'verifyAsync').mockRejectedValueOnce(failure)
    const { context, request } = createRequest(`Bearer ${token}`)
    await expect(guard.canActivate(context)).rejects.toBe(failure)
    expect(request.employeeId).toBeUndefined()
  })

  const malformedPayload = Buffer.from('{').toString('base64url')
  it.each([
    ['缺少请求头', undefined],
    ['缺少凭证', 'Bearer '],
    ['缺少认证类型', token],
    ['认证类型错误', `Basic ${token}`],
    ['凭证后有额外内容', `Bearer ${token} extra`],
    ['凭证格式错误', 'Bearer invalid'],
    ['凭证内容不是合法 JSON', `Bearer ${token.split('.')[0]}.${malformedPayload}.invalid`],
    ['签名密钥不匹配', `Bearer ${signer.sign(access, { secret: randomBytes(32) })}`],
    ['使用非约定签名算法', `Bearer ${signer.sign(access, { algorithm: 'HS384' })}`],
    ['凭证已过期', `Bearer ${signer.sign(access, { expiresIn: -1 })}`],
    ['凭证尚未生效', `Bearer ${signer.sign(access, { notBefore: 300 })}`],
    ['没有到期时间', `Bearer ${new JwtService({ secret }).sign(access)}`],
    ['没有员工主键', `Bearer ${signer.sign({ ...access, sub: undefined })}`],
    ['员工主键格式不符', `Bearer ${signer.sign({ ...access, sub: 'invalid' })}`],
    // 刻意使用能通过验签的密钥，单独验证守卫会检查凭证用途及必填字段。
    ['签名有效但用途为刷新', `Bearer ${signer.sign({ ...access, type: 'refresh' })}`],
    ['没有凭证用途', `Bearer ${signer.sign({ ...access, type: undefined })}`],
    ['没有会话标识', `Bearer ${signer.sign({ ...access, sessionId: undefined })}`],
    ['没有凭证唯一标识', `Bearer ${signer.sign({ ...access, jti: undefined })}`],
  ])('%s 时返回 401，未写入身份', async (_, authorization) => {
    const { context, request } = createRequest(authorization)
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException)
    expect(request.employeeId).toBeUndefined()
  })
})
