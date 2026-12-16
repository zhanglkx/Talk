import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { UnauthorizedException } from '@nestjs/common'
import { ExecutionContextHost } from '@nestjs/core/internal'
import { JwtService } from '@nestjs/jwt'
import { Test, type TestingModule } from '@nestjs/testing'
import { AuthGuard } from '@/modules/auth/auth.guard.js'

// 模拟没有匿名标记的路由，让守卫能读取控制器和方法上的元数据。
class ProtectedController {
  list(this: void) {}
}

describe('登录守卫', () => {
  const secret = randomBytes(32).toString('hex')
  const signer = new JwtService({ secret, signOptions: { expiresIn: 900 } })
  const verifier = new JwtService({ secret })
  const sub = randomUUIDv7()
  const access = { sub, type: 'access', sessionId: randomUUIDv7(), jti: randomUUIDv7() }
  const token = signer.sign(access)
  let moduleRef: TestingModule
  let guard: AuthGuard

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      providers: [AuthGuard, { provide: JwtService, useValue: verifier }],
    }).compile()
    guard = moduleRef.get(AuthGuard)
  })

  afterEach(() => vi.restoreAllMocks())
  afterAll(async () => {
    await moduleRef?.close()
  })

  function createRequest(authorization?: string, distinct?: string[]) {
    const request = {
      headers: { authorization },
      headersDistinct: { authorization: distinct },
      body: { employeeId: randomUUIDv7() },
      employeeId: undefined as string | undefined,
    }
    const context = new ExecutionContextHost(
      [request],
      ProtectedController,
      ProtectedController.prototype.list,
    )
    return { request, context }
  }

  it('两名员工同时访问时，只把各自凭证的员工主键写入当前请求', async () => {
    const secondId = randomUUIDv7()
    const first = createRequest(`Bearer ${token}`)
    const secondToken = signer.sign({
      sub: secondId,
      type: 'access',
      sessionId: randomUUIDv7(),
      jti: randomUUIDv7(),
    })
    const second = createRequest(`bearer ${secondToken}`)
    const results = await Promise.all([
      guard.canActivate(first.context),
      guard.canActivate(second.context),
    ])

    expect(results).toEqual([true, true])
    expect(first.request.employeeId).toBe(sub)
    expect(second.request.employeeId).toBe(secondId)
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
