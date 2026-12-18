import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { httpClient } from '@/api/http/client.ts'
import { ApiError, authApi } from '@/api/index.ts'
import { getSession } from '@/auth/session.ts'

describe('员工登录与首次改密', () => {
  const input = { uid: '  test-user  ', password: ` ${randomBytes(24).toString('hex')} ` }
  const passwords = {
    oldPassword: input.password,
    newPassword: ` Aa4!${randomBytes(6).toString('hex')} `,
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('仅去除账号两端空白，原样发送密码，匿名请求可取消', async () => {
    const data = { accessToken: randomBytes(24).toString('hex'), hasChangedInitialPassword: false }
    const post = vi.spyOn(httpClient, 'post').mockResolvedValue(data)
    const signal = new AbortController().signal
    const result = await authApi.login(input, { signal })
    expect(isDeepStrictEqual(result, data)).toBe(true)
    expect(post.mock.calls.length).toBe(1)
    const [path, body, options] = post.mock.calls[0]
    expect(path).toBe('/auth/login')
    expect(options).toEqual({ anonymous: true, signal })
    // 比较结果而非整个请求，失败时测试日志不输出密码。
    expect(isDeepStrictEqual(body, { uid: input.uid.trim(), password: input.password })).toBe(true)
  })

  it('改密只原样发送两项密码，携带当前登录凭证，禁止自动续期重发', async () => {
    const data = { accessToken: randomBytes(24).toString('hex'), hasChangedInitialPassword: true }
    const post = vi.spyOn(httpClient, 'post').mockResolvedValue(data)
    const form = { ...passwords, confirmation: passwords.newPassword, employeeId: 'ignored' }
    expect(isDeepStrictEqual(await authApi.changePassword(form), data)).toBe(true)
    expect(post.mock.calls.length).toBe(1)
    const [path, body, options] = post.mock.calls[0]
    expect(path).toBe('/auth/changePassword')
    expect(options).toEqual({ manualRenewal: true })
    expect(isDeepStrictEqual(body, passwords)).toBe(true)
  })

  it('改密成功必须明确返回已改密状态', async () => {
    vi.spyOn(httpClient, 'post').mockResolvedValue({
      accessToken: 'test',
      hasChangedInitialPassword: false,
    })
    await expect(authApi.changePassword(passwords)).rejects.toMatchObject({
      kind: 'invalid-response',
    })
  })

  it.each([
    undefined,
    null,
    {},
    'legacy-token',
    { accessToken: '', hasChangedInitialPassword: false },
    { accessToken: 'invalid token', hasChangedInitialPassword: true },
    { hasChangedInitialPassword: false },
    { accessToken: 'test' },
    { accessToken: 'test', hasChangedInitialPassword: 'false' },
    { accessToken: 'test', hasChangedInitialPassword: true, refreshToken: 'unexpected' },
  ])('登录、续期和改密都拒绝无效响应（用例 %#）', async (value) => {
    vi.spyOn(httpClient, 'post').mockResolvedValue(value)
    await expect(authApi.login(input)).rejects.toMatchObject({ kind: 'invalid-response' })
    await expect(authApi.refresh()).rejects.toMatchObject({ kind: 'invalid-response' })
    await expect(authApi.changePassword(passwords)).rejects.toMatchObject({
      kind: 'invalid-response',
    })
    expect(getSession()).toBeNull()
  })

  it('登录失败将 401 留给表单处理，不重试也不写入凭证', async () => {
    const error = new ApiError('账号或密码错误', { kind: 'http', status: 401 })
    const post = vi.spyOn(httpClient, 'post').mockRejectedValue(error)
    await expect(authApi.login(input)).rejects.toBe(error)
    expect(post.mock.calls.length).toBe(1)
    expect(getSession()).toBeNull()
  })

  it('续期和退出都是匿名 POST，只使用浏览器自带的 Cookie', async () => {
    const data = { accessToken: randomBytes(24).toString('hex'), hasChangedInitialPassword: true }
    const post = vi
      .spyOn(httpClient, 'post')
      .mockResolvedValueOnce(data)
      .mockResolvedValueOnce(null)
    expect(isDeepStrictEqual(await authApi.refresh(), data)).toBe(true)
    await expect(authApi.logout()).resolves.toBeNull()
    expect(post.mock.calls).toEqual([
      ['/auth/refresh', undefined, { anonymous: true }],
      ['/auth/logout', undefined, { anonymous: true }],
    ])
  })

  it('不接受错误形状的退出响应', async () => {
    vi.spyOn(httpClient, 'post').mockResolvedValueOnce(undefined)
    await expect(authApi.logout()).rejects.toMatchObject({ kind: 'invalid-response' })
  })
})
