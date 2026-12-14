import { httpClient, type RequestOptions } from '@/api/http/client.ts'
import { ApiError } from '@/api/http/errors.ts'
import type { LoginInput } from '@/api/auth/types.ts'

export const authApi = {
  async login(input: LoginInput, options?: Pick<RequestOptions, 'signal'>): Promise<string> {
    // 密码里的空格是密码的一部分。登录请求不携带上一份凭证。
    const token = await httpClient.post<unknown>(
      '/auth/login',
      { uid: input.uid.trim(), password: input.password },
      { anonymous: true, signal: options?.signal },
    )
    // OpenAPI 尚未描述登录成功的数据结构，先检查公共请求层解包后的值。
    if (typeof token !== 'string' || !token || /\s/.test(token)) {
      throw new ApiError('登录响应格式有误，请稍后重试', { kind: 'invalid-response' })
    }
    return token
  },
}
