import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { httpClient } from '@/api/http/client.ts'
import { ApiError, authApi } from '@/api/index.ts'
import { getSession } from '@/auth/session.ts'

describe('员工登录', () => {
  const input = { uid: '  test-user  ', password: ` ${randomBytes(24).toString('hex')} ` }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('仅去除账号两端空白，原样发送密码，匿名请求可取消', async () => {
    const token = randomBytes(24).toString('hex')
    const post = vi.spyOn(httpClient, 'post').mockResolvedValue(token)
    const signal = new AbortController().signal
    const result = await authApi.login(input, { signal })
    expect(result === token).toBe(true)
    expect(post.mock.calls.length).toBe(1)
    const [path, data, options] = post.mock.calls[0]
    expect(path).toBe('/auth/login')
    expect(options).toEqual({ anonymous: true, signal })
    // 比较结果而非整个请求，失败时测试日志不输出密码。
    expect(isDeepStrictEqual(data, { uid: input.uid.trim(), password: input.password })).toBe(true)
  })

  it.each([undefined, null, {}, '', '   ', 'invalid token'])(
    '无效响应不能作为登录凭证（用例 %#）',
    async (value) => {
      vi.spyOn(httpClient, 'post').mockResolvedValue(value)
      await expect(authApi.login(input)).rejects.toMatchObject({ kind: 'invalid-response' })
      expect(getSession()).toBeNull()
    },
  )

  it('登录失败将 401 留给表单处理，不重试也不写入凭证', async () => {
    const error = new ApiError('账号或密码错误', { kind: 'http', status: 401 })
    const post = vi.spyOn(httpClient, 'post').mockRejectedValue(error)
    await expect(authApi.login(input)).rejects.toBe(error)
    expect(post.mock.calls.length).toBe(1)
    expect(getSession()).toBeNull()
  })

  it('续期和退出都是匿名 POST，只使用浏览器自带的 Cookie', async () => {
    const token = randomBytes(24).toString('hex')
    const post = vi
      .spyOn(httpClient, 'post')
      .mockResolvedValueOnce(token)
      .mockResolvedValueOnce(null)
    expect((await authApi.refresh()) === token).toBe(true)
    await expect(authApi.logout()).resolves.toBeNull()
    expect(post.mock.calls).toEqual([
      ['/auth/refresh', undefined, { anonymous: true }],
      ['/auth/logout', undefined, { anonymous: true }],
    ])
  })

  it('不接受错误形状的续期和退出响应', async () => {
    vi.spyOn(httpClient, 'post').mockResolvedValueOnce(null).mockResolvedValueOnce(undefined)
    await expect(authApi.refresh()).rejects.toMatchObject({ kind: 'invalid-response' })
    await expect(authApi.logout()).rejects.toMatchObject({ kind: 'invalid-response' })
  })
})
