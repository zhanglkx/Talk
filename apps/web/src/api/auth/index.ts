import { httpClient, type RequestOptions } from '@/api/http/client.ts'
import { ApiError } from '@/api/http/errors.ts'
import type {
  ChangePasswordInput,
  ChangePasswordResult,
  LoginInput,
  LoginResult,
  LogoutResult,
  RefreshResult,
} from '@/api/auth/types.ts'

function readAuthResult(data: unknown): LoginResult {
  if (
    !data ||
    typeof data !== 'object' ||
    !('accessToken' in data) ||
    typeof data.accessToken !== 'string' ||
    !data.accessToken ||
    /\s/.test(data.accessToken) ||
    !('hasChangedInitialPassword' in data) ||
    typeof data.hasChangedInitialPassword !== 'boolean' ||
    Object.keys(data).length !== 2
  ) {
    throw new ApiError('登录响应格式有误，请稍后重试', { kind: 'invalid-response' })
  }
  return {
    accessToken: data.accessToken,
    hasChangedInitialPassword: data.hasChangedInitialPassword,
  }
}

export const authApi = {
  async login(input: LoginInput, options?: Pick<RequestOptions, 'signal'>): Promise<LoginResult> {
    // 密码里的空格是密码的一部分。登录请求不携带上一份凭证。
    const data = await httpClient.post<unknown>(
      '/auth/login',
      { uid: input.uid.trim(), password: input.password },
      { anonymous: true, signal: options?.signal },
    )
    return readAuthResult(data)
  },

  async changePassword({
    oldPassword,
    newPassword,
  }: ChangePasswordInput): Promise<ChangePasswordResult> {
    const data = await httpClient.post<unknown>(
      '/auth/changePassword',
      { oldPassword, newPassword },
      { manualRenewal: true },
    )
    const result = readAuthResult(data)
    if (!result.hasChangedInitialPassword) {
      throw new ApiError('改密响应格式有误', { kind: 'invalid-response' })
    }
    return { accessToken: result.accessToken, hasChangedInitialPassword: true }
  },

  // 由浏览器自动携带 HttpOnly Cookie。这两个请求都不使用业务请求的凭证或取消信号。
  async refresh(): Promise<RefreshResult> {
    const data = await httpClient.post<unknown>('/auth/refresh', undefined, { anonymous: true })
    return readAuthResult(data)
  },

  async logout(): Promise<LogoutResult> {
    const result = await httpClient.post<unknown>('/auth/logout', undefined, { anonymous: true })
    if (result !== null) {
      throw new ApiError('退出响应格式有误，请重试', { kind: 'invalid-response' })
    }
    return result
  },
}
