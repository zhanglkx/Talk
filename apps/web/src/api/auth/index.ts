import { httpClient, type RequestOptions } from '@/api/http/client.ts'
import { ApiError } from '@/api/http/errors.ts'
import type { AccessToken, LoginInput, LogoutResult, RefreshedToken } from '@/api/auth/types.ts'

function readAccessToken(token: unknown): AccessToken {
  if (typeof token !== 'string' || !token || /\s/.test(token)) {
    throw new ApiError('登录响应格式有误，请稍后重试', { kind: 'invalid-response' })
  }
  return token
}

export const authApi = {
  async login(input: LoginInput, options?: Pick<RequestOptions, 'signal'>): Promise<AccessToken> {
    // 密码里的空格是密码的一部分。登录请求不携带上一份凭证。
    const token = await httpClient.post<unknown>(
      '/auth/login',
      { uid: input.uid.trim(), password: input.password },
      { anonymous: true, signal: options?.signal },
    )
    return readAccessToken(token)
  },

  // 由浏览器自动携带 HttpOnly Cookie。这两个请求都不使用业务请求的凭证或取消信号。
  async refresh(): Promise<RefreshedToken> {
    const token = await httpClient.post<unknown>('/auth/refresh', undefined, { anonymous: true })
    return readAccessToken(token)
  },

  async logout(): Promise<LogoutResult> {
    const result = await httpClient.post<unknown>('/auth/logout', undefined, { anonymous: true })
    if (result !== null) {
      throw new ApiError('退出响应格式有误，请重试', { kind: 'invalid-response' })
    }
    return result
  },
}
