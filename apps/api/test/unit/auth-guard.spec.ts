import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { UnauthorizedException } from '@nestjs/common'
import { ExecutionContextHost } from '@nestjs/core/internal'
import { JwtService } from '@nestjs/jwt'
import { AuthGuard } from '@/modules/auth/auth.guard.js'

describe('登录守卫', () => {
  const secret = randomBytes(32).toString('hex')
  const signer = new JwtService({ secret, signOptions: { expiresIn: 900 } })
  const guard = new AuthGuard(new JwtService({ secret }))
  const sub = randomUUIDv7()
  const token = signer.sign({ sub })

  function createRequest(authorization?: string, distinct?: string[]) {
    const request = {
      headers: { authorization },
      headersDistinct: { authorization: distinct },
      body: { employeeId: randomUUIDv7() },
      employeeId: undefined as string | undefined,
    }
    return { request, context: new ExecutionContextHost([request]) }
  }

  it('两名员工同时访问时，只把各自凭证的员工主键写入当前请求', async () => {
    const secondId = randomUUIDv7()
    const first = createRequest(`Bearer ${token}`)
    const second = createRequest(`bearer ${signer.sign({ sub: secondId })}`)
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
    const verifier = new JwtService({ secret })
    const failure = new Error('验签服务异常')
    vi.spyOn(verifier, 'verifyAsync').mockRejectedValueOnce(failure)
    const { context, request } = createRequest(`Bearer ${token}`)
    await expect(new AuthGuard(verifier).canActivate(context)).rejects.toBe(failure)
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
    ['签名密钥不匹配', `Bearer ${signer.sign({ sub }, { secret: randomBytes(32) })}`],
    ['使用非约定签名算法', `Bearer ${signer.sign({ sub }, { algorithm: 'HS384' })}`],
    ['凭证已过期', `Bearer ${signer.sign({ sub }, { expiresIn: -1 })}`],
    ['凭证尚未生效', `Bearer ${signer.sign({ sub }, { notBefore: 300 })}`],
    ['没有到期时间', `Bearer ${new JwtService({ secret }).sign({ sub })}`],
    ['没有员工主键', `Bearer ${signer.sign({})}`],
    ['员工主键格式不符', `Bearer ${signer.sign({ sub: 'invalid' })}`],
  ])('%s 时返回 401，未写入身份', async (_, authorization) => {
    const { context, request } = createRequest(authorization)
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException)
    expect(request.employeeId).toBeUndefined()
  })
})
