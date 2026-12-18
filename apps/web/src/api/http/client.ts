import axios from 'axios'
import type { AxiosResponse, Method } from 'axios'
import { ApiError, normalizeApiError } from '@/api/http/errors.ts'
import { getSession } from '@/auth/store.ts'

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

type HttpOptions = RequestOptions & {
  anonymous?: boolean
  // 改密在写 Cookie 之前自行续期。持锁期间再次排队续期会等到自己释放锁。
  manualRenewal?: boolean
  // 仅由业务模块为已确认受全局守卫保护的写接口开启。
  retryOnGuardRejection?: boolean
}

// API 只接受 GET 和 POST，其他方法返回 405（见 .cursor/rules/http-methods.mdc）
type HttpMethod = Extract<Method, 'GET' | 'POST'>

interface HttpClient {
  get<T>(path: ApiPath, options?: HttpOptions): Promise<T>
  post<T>(path: ApiPath, data?: unknown, options?: HttpOptions): Promise<T>
}

// 普通 401 不能证明写入没有发生。只有当前全局守卫的完整响应才允许重放已声明的写请求。
function rejectedByGuard(error: unknown) {
  if (!axios.isAxiosError<{ code?: unknown; message?: unknown; requestId?: unknown }>(error))
    return false
  const response = error.response
  const body = response?.data
  return (
    response?.status === 401 &&
    body?.code === 401 &&
    body.message === '请重新登录' &&
    typeof body.requestId === 'string' &&
    !!body.requestId.trim() &&
    body.requestId === response.headers['x-request-id']
  )
}

function canceled() {
  return new ApiError('请求已取消', { kind: 'canceled' })
}

// 一个查询离开页面只取消它自己的等待，其他请求仍可使用这次续期。
function waitForRefresh(pending: Promise<void>, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(canceled())
    const abort = () => reject(canceled())
    signal.addEventListener('abort', abort, { once: true })
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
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
    const session = options.anonymous ? null : config.getSession?.()
    const signal =
      session && options.signal
        ? AbortSignal.any([session.signal, options.signal])
        : (session?.signal ?? options.signal)

    // 闲置时不清空表单，也不无限延长登录。下一次业务操作先检查到期时间。
    if (signal?.aborted) throw canceled()
    const previouslyAllowed = session?.hasChangedInitialPassword
    const renewedBeforeSend = !options.manualRenewal && session?.needsRefresh()
    if (session && renewedBeforeSend)
      await waitForRefresh(session.renew(), signal ?? session.signal)

    for (let attempt = 0; ; attempt++) {
      // 续期或别的请求可能刚刚发现必须改密。此时不要继续发送原来的业务请求。
      if (signal?.aborted || (previouslyAllowed && !session.hasChangedInitialPassword))
        throw canceled()
      const token = session?.accessToken
      try {
        const response = await transport.request<unknown, AxiosResponse<unknown, unknown>, unknown>(
          {
            method,
            url: path,
            data,
            signal,
            timeout: options.timeout,
            params: options.params,
            headers: token
              ? { ...options.headers, Authorization: `Bearer ${token}` }
              : options.headers,
          },
        )
        if (signal?.aborted) throw canceled()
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
      } catch (error) {
        if (signal?.aborted) throw canceled()
        const failure = normalizeApiError(error)
        if (failure.status === 403 && failure.code === 40301) session?.requirePasswordChange()
        if (
          !session ||
          options.manualRenewal ||
          failure.status !== 401 ||
          renewedBeforeSend ||
          attempt > 0
        )
          throw failure
        if (method === 'POST' && !(options.retryOnGuardRejection && rejectedByGuard(error))) {
          throw failure
        }

        await waitForRefresh(session.renew(token), signal ?? session.signal)
      }
    }
  }

  return {
    get: (path, options) => request('GET', path, undefined, options),
    post: (path, data, options) => request('POST', path, data, options),
  }
}

export const httpClient = createHttpClient({ getSession })
