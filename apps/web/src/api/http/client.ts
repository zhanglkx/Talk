import axios from 'axios'
import type { AxiosResponse, Method } from 'axios'
import { ApiError, normalizeApiError } from '@/api/http/errors.ts'
import { getSession } from '@/auth/session.ts'

export type QueryValue = string | number | boolean | null | undefined
export type QueryParams = Record<string, QueryValue | readonly QueryValue[]>

export interface RequestOptions {
  signal?: AbortSignal
  timeout?: number
  params?: QueryParams
  headers?: Record<string, string>
}

type ApiPath = `/${string}`

interface HttpClientConfig {
  baseURL?: string
  timeout?: number
  getSession?: typeof getSession
}

type HttpOptions = RequestOptions & { anonymous?: boolean }

// API 只接受 GET 和 POST，其他方法返回 405（见 .cursor/rules/http-methods.mdc）
type HttpMethod = Extract<Method, 'GET' | 'POST'>

interface HttpClient {
  get<T>(path: ApiPath, options?: HttpOptions): Promise<T>
  post<T>(path: ApiPath, data?: unknown, options?: HttpOptions): Promise<T>
}

// 业务模块共用下面的单例；工厂用于隔离配置，并让契约测试连接本机虚构 HTTP 服务。
export function createHttpClient(config: HttpClientConfig = {}): HttpClient {
  const transport = axios.create({
    baseURL: config.baseURL ?? '/api/v1',
    timeout: config.timeout ?? 10_000,
    allowAbsoluteUrls: false,
    headers: { Accept: 'application/json' },
    responseType: 'json',
    transitional: { silentJSONParsing: false, clarifyTimeoutError: true },
  })

  async function request<T>(
    method: HttpMethod,
    path: ApiPath,
    data: unknown,
    options: HttpOptions = {},
  ): Promise<T> {
    // 记住发请求时的登录。匿名登录失败由表单处理，不能让它影响当前员工。
    const session = options.anonymous ? null : config.getSession?.()
    try {
      const token = session?.accessToken
      // 页面取消查询或员工退出时都要中止请求，包括没有单独传 signal 的写操作。
      const signal =
        session && options.signal
          ? AbortSignal.any([session.signal, options.signal])
          : (session?.signal ?? options.signal)
      // 逐项传递可覆盖的配置，调用方不能借助 options 更换统一地址或关闭错误检查。
      const response = await transport.request<unknown, AxiosResponse<unknown, unknown>, unknown>({
        method,
        url: path,
        data,
        signal,
        timeout: options.timeout,
        params: options.params,
        headers: token ? { ...options.headers, Authorization: `Bearer ${token}` } : options.headers,
      })
      // Axios 对 204 返回空字符串，这里统一成 void，避免调用方对空响应做 JSON 解析。
      if (response.status === 204) return undefined as T
      const payload = response.data
      if (
        typeof payload !== 'object' ||
        payload === null ||
        !('data' in payload) ||
        !('requestId' in payload) ||
        typeof payload.requestId !== 'string' ||
        !payload.requestId.trim()
      ) {
        throw new ApiError('服务器响应格式有误，请稍后重试', { kind: 'invalid-response' })
      }
      return payload.data as T
    } catch (error: unknown) {
      const failure = normalizeApiError(error)
      if (failure.status === 401) session?.end('expired')
      throw failure
    }
  }

  return {
    get: (path, options) => request('GET', path, undefined, options),
    post: (path, data, options) => request('POST', path, data, options),
  }
}

export const httpClient = createHttpClient({ getSession })
