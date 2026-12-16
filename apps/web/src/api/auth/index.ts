import { httpClient, type RequestOptions } from '@/api/http/client.ts'
import { ApiError } from '@/api/http/errors.ts'
import type { AccessToken, LoginInput } from '@/api/auth/types.ts'

export const authApi = {
  async login(input: LoginInput, options?: Pick<RequestOptions, 'signal'>): Promise<AccessToken> {
    // 密码里的空格是密码的一部分。登录请求不携带上一份凭证。
    const token = await httpClient.post<unknown>(
      '/auth/login',
      { uid: input.uid.trim(), password: input.password },
      { anonymous: true, signal: options?.signal },
    )
    // 刷新凭证由浏览器管理，登录响应只接收访问凭证字符串。
    if (typeof token !== 'string' || !token || /\s/.test(token)) {
      throw new ApiError('登录响应格式有误，请稍后重试', { kind: 'invalid-response' })
    }
    return token
  },
}
