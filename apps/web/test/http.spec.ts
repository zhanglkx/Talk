import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHttpClient } from '@/api/http/client.ts'
import { ApiError, authApi, isRequestCanceled } from '@/api/index.ts'
import { getSession, sessionStore, startSession } from '@/auth/session.ts'
import { refetchAfterWrite } from '@/query-client.ts'

interface EchoResponse {
  method: string
  path: string
  query: Record<string, string>
  body: unknown
  contentType: string
}

function json(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify(data))
}

function success(response: ServerResponse, data: unknown) {
  const requestId = 'test-request-id'
  response.setHeader('X-Request-Id', requestId)
  json(response, 200, { data, requestId })
}

describe('公共 HTTP 请求契约', () => {
  const firstLogin = { accessToken: 'test-first', hasChangedInitialPassword: true }
  const secondLogin = { accessToken: 'test-second', hasChangedInitialPassword: true }
  let baseURL: string
  let client: ReturnType<typeof createHttpClient>
  let onSlowRequest: (() => void) | undefined
  let writeFailureCount = 0
  let received: string[]
  let releaseLate: (() => void) | undefined

  // 只启动本机虚构 HTTP 服务，不连接业务 API、数据库或外网。
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname.replace(/^\/api\/v1/, '')
    if (path.startsWith('/protected/')) {
      const fresh = request.headers.authorization === 'Bearer test-second'
      received.push(path + (fresh ? '/new' : '/old'))
      if (fresh && path !== '/protected/always') return success(response, 'ok')
      const reject = () => {
        response.setHeader('X-Request-Id', 'guard-id')
        json(response, 401, {
          code: 401,
          message: path === '/protected/other' ? '缺少申请人身份' : '请重新登录',
          requestId: path === '/protected/mismatch' ? 'other-id' : 'guard-id',
        })
      }
      if (path === '/protected/late') releaseLate = reject
      else reject()
      return
    }

    if (path === '/health') return success(response, { status: 'ok' })
    if (path === '/unauthorized') return json(response, 401, { message: '请先登录' })
    if (path === '/forbidden') return json(response, 403, { message: '没有操作权限' })
    if (path === '/denied') return json(response, 403, { code: 40302, message: '无权访问' })
    if (path === '/password-required') {
      received.push(request.method ?? '')
      return json(response, 403, {
        code: 40301,
        message: '请先修改初始密码',
        requestId: 'guard-id',
      })
    }
    if (path === '/identity') {
      const auth = request.headers.authorization
      if (!auth) return success(response, 'anonymous')
      if (auth === 'Bearer test-first') return success(response, 'first')
      if (auth === 'Bearer test-second') return success(response, 'second')
      return success(response, 'unexpected')
    }
    if (path === '/expense-types') return success(response, [{ name: '差旅' }])
    if (path === '/null-data') return success(response, null)
    if (path === '/missing-data') return json(response, 200, { requestId: 'test-request-id' })
    if (path === '/missing-request-id') return json(response, 200, { data: { status: 'ok' } })
    if (path === '/conflict') {
      return json(response, 409, { message: '名称已存在', error: 'Conflict', statusCode: 409 })
    }
    if (path === '/validation') {
      return json(response, 400, { message: ['名称不能为空', '说明过长'] })
    }
    if (path === '/field-errors') {
      response.setHeader('X-Request-Id', 'header-request-id')
      return json(response, 400, {
        code: 400,
        message: '请求参数有误',
        requestId: 'header-request-id',
        fieldErrors: [
          { path: ['items', 1, 'amountCents'], message: '金额必须大于 0', detail: 'test-only' },
          { path: ['reason'], message: '请填写事由' },
        ],
      })
    }
    if (path === '/invalid-field-errors') {
      return json(response, 400, {
        code: 400,
        message: '请求参数有误',
        fieldErrors: [
          { path: ['reason'], message: '请填写事由' },
          { path: ['items', -1, 'amountCents'], message: '金额必须大于 0' },
        ],
      })
    }
    if (path === '/server-field-errors') {
      return json(response, 503, {
        message: 'fictional internal detail',
        fieldErrors: [{ path: ['reason'], message: 'fictional internal detail' }],
      })
    }
    if (path === '/business-error' || path === '/string-business-code') {
      response.setHeader('X-Request-Id', 'header-request-id')
      return json(response, 409, {
        code: path === '/business-error' ? 40901 : '40901',
        message: '名称已存在',
        requestId: 'body-request-id',
      })
    }
    if (path === '/body-request-id') {
      return json(response, 400, { message: '请求无效', requestId: 'body-request-id' })
    }
    if (path === '/unavailable') {
      writeFailureCount += 1
      return json(response, 503, { message: 'fictional internal database detail' })
    }
    if (path === '/bad-gateway') {
      response.writeHead(502, { 'Content-Type': 'text/html', 'X-Request-Id': 'gateway-request-id' })
      return response.end('<html>fictional gateway detail</html>')
    }
    if (path === '/bad-json') {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      return response.end('{invalid json')
    }
    if (path === '/empty') {
      response.writeHead(204)
      return response.end()
    }
    if (path === '/disconnect') return request.socket.destroy()
    if (path === '/slow') {
      onSlowRequest?.()
      const timer = setTimeout(() => success(response, { status: 'ok' }), 500)
      response.once('close', () => clearTimeout(timer))
      return
    }

    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('error', () => response.destroy())
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const contentType = request.headers['content-type'] ?? ''
      success(response, {
        method: request.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        body: text && contentType.includes('application/json') ? JSON.parse(text) : text,
        contentType,
        testHeader: request.headers['x-test-request'],
      })
    })
  })

  beforeAll(async () => {
    vi.stubEnv('NO_PROXY', '127.0.0.1')
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('测试 HTTP 服务未启动')
    baseURL = `http://127.0.0.1:${address.port}/api/v1`
  })

  beforeEach(() => {
    client = createHttpClient({ baseURL, timeout: 2000, getSession })
    writeFailureCount = 0
    received = []
  })

  afterEach(() => {
    onSlowRequest = undefined
    releaseLate = undefined
    vi.restoreAllMocks()
    getSession()?.end('logout')
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    server.closeAllConnections()
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    }
  })

  it('健康检查只返回成功响应中的业务数据', async () => {
    await expect(client.get('/health')).resolves.toEqual({ status: 'ok' })
  })

  it('每次请求使用当前凭证，匿名请求不带凭证，清空后不再发送旧值', async () => {
    await expect(client.get('/identity')).resolves.toBe('anonymous')
    startSession(firstLogin)
    await expect(client.get('/identity')).resolves.toBe('first')
    await expect(client.post('/identity', {}, { anonymous: true })).resolves.toBe('anonymous')
    startSession(secondLogin)
    await expect(client.post('/identity', {})).resolves.toBe('second')
    getSession()?.end('logout')
    await expect(client.get('/identity')).resolves.toBe('anonymous')
  })

  it('只有续期也返回 401 才清除当前凭证，取消同一次登录中正在保存的草稿', async () => {
    const refresh = vi
      .spyOn(authApi, 'refresh')
      .mockRejectedValue(new ApiError('请重新登录', { kind: 'http', status: 401 }))
    startSession(firstLogin)
    const received = new Promise<void>((resolve) => {
      onSlowRequest = resolve
    })
    const saving = expect(client.post('/slow', {})).rejects.toMatchObject({ kind: 'canceled' })
    await received
    await expect(client.get('/unauthorized')).rejects.toMatchObject({ kind: 'canceled' })
    expect(refresh.mock.calls.length).toBe(1)
    await saving
    expect(sessionStore.getState().expired).toBe(true)
    await expect(client.get('/identity')).resolves.toBe('anonymous')
  })

  it('并发查询和保存共用一次续期，新查询等待，旧 401 迟到也只重放一次', async () => {
    let finish!: (result: typeof firstLogin) => void
    const refresh = vi.spyOn(authApi, 'refresh').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    startSession(firstLogin)
    const late = client.get('/protected/late')
    const list = client.get('/protected/list')
    const save = client.post('/protected/save', { reason: '交通' }, { retryOnGuardRejection: true })
    await vi.waitFor(() => {
      expect(received.length).toBe(3)
      expect(refresh.mock.calls.length).toBe(1)
    })
    const controller = new AbortController()
    const cancel = client.get('/protected/canceled', { signal: controller.signal })
    const queued = client.get('/protected/new-query')
    controller.abort()
    await expect(cancel).rejects.toMatchObject({ kind: 'canceled' })
    finish(secondLogin)
    await expect(Promise.all([list, save, queued])).resolves.toEqual(['ok', 'ok', 'ok'])
    releaseLate!()
    await expect(late).resolves.toBe('ok')
    expect(refresh.mock.calls.length).toBe(1)
    expect(received.sort()).toEqual(
      [
        '/protected/list/old',
        '/protected/save/old',
        '/protected/late/old',
        '/protected/list/new',
        '/protected/save/new',
        '/protected/late/new',
        '/protected/new-query/new',
      ].sort(),
    )
  })

  it('本地已到期直接用新凭证发送，重发后仍为 401 也不会循环', async () => {
    const refresh = vi.spyOn(authApi, 'refresh').mockResolvedValue(secondLogin)
    const payload = Buffer.from(JSON.stringify({ exp: 1 })).toString('base64url')
    startSession({ ...firstLogin, accessToken: `header.${payload}.signature` })
    await expect(client.get('/protected/list')).resolves.toBe('ok')
    expect(received).toEqual(['/protected/list/new'])
    startSession(firstLogin)
    await expect(client.get('/protected/always')).rejects.toMatchObject({ status: 401 })
    expect(refresh.mock.calls.length).toBe(2)
    expect(received.slice(1)).toEqual(['/protected/always/old', '/protected/always/new'])
  })

  it('续期失败后迟到的 401 共用失败结果，下一次操作可以重试', async () => {
    const refresh = vi
      .spyOn(authApi, 'refresh')
      .mockRejectedValueOnce(new ApiError('服务故障', { kind: 'http', status: 503 }))
      .mockResolvedValueOnce(secondLogin)
    startSession(firstLogin)
    const late = client.get('/protected/late')
    await vi.waitFor(() => expect(releaseLate).toBeDefined())
    await expect(client.get('/protected/list')).rejects.toMatchObject({ kind: 'refresh' })
    releaseLate!()
    await expect(late).rejects.toMatchObject({ kind: 'refresh' })
    expect(refresh.mock.calls.length).toBe(1)
    await expect(client.get('/protected/list')).resolves.toBe('ok')
    expect(refresh.mock.calls.length).toBe(2)
    expect(received).toEqual(['/protected/late/old', '/protected/list/old', '/protected/list/new'])
  })

  it('没有明确的守卫拒绝证据或业务未授权重发的 POST 不重试', async () => {
    const refresh = vi.spyOn(authApi, 'refresh').mockResolvedValue(secondLogin)
    startSession(firstLogin)
    for (const path of ['/unauthorized', '/protected/other', '/protected/mismatch'] as const) {
      await expect(client.post(path, {}, { retryOnGuardRejection: true })).rejects.toMatchObject({
        status: 401,
      })
    }
    await expect(client.post('/protected/save', {})).rejects.toMatchObject({ status: 401 })
    expect(received.length).toBe(3)
    expect(refresh.mock.calls.length).toBe(0)
  })

  it('旧登录正在等待续期时换人，原草稿不会以新身份提交', async () => {
    let finish!: (result: typeof firstLogin) => void
    const refresh = vi.spyOn(authApi, 'refresh').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    startSession(firstLogin)
    const old = client.post('/protected/save', {}, { retryOnGuardRejection: true })
    const canceled = expect(old).rejects.toMatchObject({ kind: 'canceled' })
    await vi.waitFor(() => expect(refresh.mock.calls.length).toBe(1))
    startSession(secondLogin)
    finish(firstLogin)
    await canceled
    await expect(client.get('/identity')).resolves.toBe('second')
    expect(received).toEqual(['/protected/save/old'])
  })

  it('写入结果未知时不重发，断网、超时和 5xx 均保留登录', async () => {
    startSession(firstLogin)
    const refresh = vi.spyOn(authApi, 'refresh')
    const options = { retryOnGuardRejection: true }
    await expect(client.post('/unavailable', {}, options)).rejects.toMatchObject({ status: 503 })
    await expect(client.post('/disconnect', {}, options)).rejects.toMatchObject({ kind: 'network' })
    await expect(client.post('/slow', {}, { ...options, timeout: 25 })).rejects.toMatchObject({
      kind: 'timeout',
    })
    expect(writeFailureCount).toBe(1)
    expect(refresh.mock.calls.length).toBe(0)
    await expect(client.get('/identity')).resolves.toBe('first')
  })

  it('只有 40301 会要求改密，40302 保留业务页面，两者均不续期', async () => {
    startSession(firstLogin)
    const session = getSession()!
    const refresh = vi.spyOn(authApi, 'refresh')
    await expect(client.get('/denied')).rejects.toMatchObject({ status: 403, code: 40302 })
    expect(session.hasChangedInitialPassword).toBe(true)
    const failure = await client.post<never>('/password-required').catch((error: Error) => error)
    expect(failure).toMatchObject({ status: 403, code: 40301 })
    expect(refetchAfterWrite(failure)).toBe('none')
    expect(session.hasChangedInitialPassword).toBe(false)
    expect(getSession() === session).toBe(true)
    expect(refresh.mock.calls.length).toBe(0)
  })

  it('续期发现尚未改密时取消等待中的业务重发', async () => {
    startSession(firstLogin)
    vi.spyOn(authApi, 'refresh').mockResolvedValue({
      ...secondLogin,
      hasChangedInitialPassword: false,
    })
    await expect(client.get('/protected/list')).rejects.toMatchObject({ kind: 'canceled' })
    expect(received).toEqual(['/protected/list/old'])
    expect(getSession()?.hasChangedInitialPassword).toBe(false)
  })

  it('改密自行管理续期，请求只使用一次当前访问凭证', async () => {
    startSession({ ...firstLogin, hasChangedInitialPassword: false })
    const refresh = vi.spyOn(authApi, 'refresh')
    await expect(
      client.post('/protected/change', {}, { manualRenewal: true }),
    ).rejects.toMatchObject({ status: 401 })
    expect(received).toEqual(['/protected/change/old'])
    expect(refresh.mock.calls.length).toBe(0)
  })

  it('待改密的 40301 保留登录和业务码，不续期也不重发读写请求', async () => {
    startSession({ ...firstLogin, hasChangedInitialPassword: false })
    const session = getSession()
    const refresh = vi.spyOn(authApi, 'refresh').mockResolvedValue(secondLogin)
    const error = { status: 403, code: 40301 }
    await expect(client.get('/password-required')).rejects.toMatchObject(error)
    await expect(
      client.post('/password-required', {}, { retryOnGuardRejection: true }),
    ).rejects.toMatchObject(error)
    expect(received).toEqual(['GET', 'POST'])
    expect(refresh).not.toHaveBeenCalled()
    expect(getSession() === session).toBe(true)
    expect(session?.hasChangedInitialPassword).toBe(false)
  })

  it('登录接口的 401 和其他接口的 403、503 或断网都不会结束当前登录', async () => {
    startSession(firstLogin)
    await expect(client.post('/unauthorized', {}, { anonymous: true })).rejects.toMatchObject({
      status: 401,
    })
    await expect(client.get('/forbidden')).rejects.toMatchObject({ status: 403 })
    await expect(client.get('/unavailable')).rejects.toMatchObject({ status: 503 })
    await expect(client.get('/disconnect')).rejects.toMatchObject({ kind: 'network' })
    await expect(client.get('/identity')).resolves.toBe('first')
  })

  it('切换账号取消旧查询，调用方也能独立取消新查询', async () => {
    startSession(firstLogin)
    const controller = new AbortController()
    const received = new Promise<void>((resolve) => {
      onSlowRequest = resolve
    })
    const old = client.get('/slow', { signal: controller.signal })
    const canceled = expect(old).rejects.toMatchObject({ kind: 'canceled' })
    await received
    startSession(secondLogin)
    await canceled
    expect(controller.signal.aborted).toBe(false)
    controller.abort()
    await expect(client.get('/health', { signal: controller.signal })).rejects.toMatchObject({
      kind: 'canceled',
    })
    await expect(client.get('/identity')).resolves.toBe('second')
  })

  it('类型列表解包后仍是数组', async () => {
    await expect(client.get('/expense-types')).resolves.toEqual([{ name: '差旅' }])
  })

  it('业务数据可以显式为 null', async () => {
    await expect(client.get('/null-data')).resolves.toBeNull()
  })

  it.each(['/missing-data', '/missing-request-id'] as const)(
    '成功响应 %s 缺少约定字段时报告响应格式错误',
    async (path) => {
      await expect(client.get(path)).rejects.toMatchObject({ kind: 'invalid-response' })
    },
  )

  it('正确编码查询参数，保留服务端响应结构', async () => {
    const result = await client.get<EchoResponse>('/echo', {
      params: { name: '研发&财务', enabled: false, page: 2 },
    })
    expect(result).toMatchObject({
      method: 'GET',
      path: '/api/v1/echo',
      query: { name: '研发&财务', enabled: 'false', page: '2' },
    })
  })

  it('只提供 GET 和 POST 两种请求方法', () => {
    expect(Object.keys(client).sort()).toStrictEqual(['get', 'post'])
  })

  it('POST 自动发送 JSON 请求体', async () => {
    const result = await client.post<EchoResponse>('/echo', { name: '差旅', enabled: false })
    expect(result.contentType).toContain('application/json')
    expect(result).toMatchObject({
      method: 'POST',
      body: { name: '差旅', enabled: false },
    })
  })

  it('POST 传递调用方请求头', async () => {
    await expect(
      client.post('/echo', undefined, { headers: { 'X-Test-Request': 'fictional' } }),
    ).resolves.toMatchObject({ method: 'POST', testHeader: 'fictional' })
  })

  it('FormData 自动生成 multipart boundary', async () => {
    const form = new FormData()
    form.append('description', '虚构发票')
    const result = await client.post<EchoResponse>('/echo', form)
    expect(result.contentType).toMatch(/^multipart\/form-data; boundary=/)
    expect(result.body).toContain('name="description"')
    expect(result.body).toContain('虚构发票')
  })

  it('204 无响应体时返回 undefined', async () => {
    await expect(client.post<void>('/empty')).resolves.toBeUndefined()
  })

  it('保留 Nest 默认错误中的 HTTP 状态码和业务提示', async () => {
    await expect(client.post('/conflict', { name: '差旅' })).rejects.toMatchObject({
      name: 'ApiError',
      kind: 'http',
      status: 409,
      message: '名称已存在',
    })
  })

  it('兼容字段校验提示数组', async () => {
    await expect(client.post('/validation', {})).rejects.toMatchObject({
      kind: 'http',
      status: 400,
      message: '名称不能为空；说明过长',
    })
  })

  it('保留数字业务错误码，优先使用响应头里的请求编号', async () => {
    await expect(client.get('/business-error')).rejects.toMatchObject({
      kind: 'http',
      status: 409,
      code: 40901,
      message: '名称已存在',
      requestId: 'header-request-id',
    })
  })

  it('服务返回字符串错误码时保留 HTTP 状态和错误提示', async () => {
    await expect(client.get('/string-business-code')).rejects.toMatchObject({
      kind: 'http',
      status: 409,
      code: undefined,
      message: '名称已存在',
    })
  })

  it('400 保留字段错误的路径和提示，只取约定的属性', async () => {
    const error = await client.post('/field-errors', {}).catch((error: unknown) => error)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      kind: 'http',
      status: 400,
      code: 400,
      message: '请求参数有误',
      requestId: 'header-request-id',
    })
    expect((error as ApiError).fieldErrors).toStrictEqual([
      { path: ['items', 1, 'amountCents'], message: '金额必须大于 0' },
      { path: ['reason'], message: '请填写事由' },
    ])
  })

  it.each(['/invalid-field-errors', '/server-field-errors', '/conflict'] as const)(
    '%s 没有合格字段错误时省略 fieldErrors',
    async (path) => {
      const error = await client.post(path, {}).catch((error: unknown) => error)
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).fieldErrors).toBeUndefined()
    },
  )

  it('响应头没有请求编号时使用响应体中的编号', async () => {
    await expect(client.get('/body-request-id')).rejects.toMatchObject({
      requestId: 'body-request-id',
    })
  })

  it('5xx 返回统一提示，一次写请求只发送一次', async () => {
    await expect(client.post('/unavailable', { name: '差旅' })).rejects.toMatchObject({
      kind: 'http',
      status: 503,
      message: '服务暂时不可用，请稍后重试',
    })
    expect(writeFailureCount).toBe(1)
  })

  it('网关返回 HTML 时仍保留 502 和请求编号', async () => {
    await expect(client.get('/bad-gateway')).rejects.toMatchObject({
      kind: 'http',
      status: 502,
      requestId: 'gateway-request-id',
      message: '服务暂时不可用，请稍后重试',
    })
  })

  it('成功响应不是合法 JSON 时报告响应格式错误', async () => {
    await expect(client.get('/bad-json')).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('连接中断时报告网络错误', async () => {
    await expect(client.get('/disconnect')).rejects.toMatchObject({ kind: 'network' })
  })

  it('超时错误和网络错误可以区分', async () => {
    await expect(client.get('/slow', { timeout: 25 })).rejects.toMatchObject({ kind: 'timeout' })
  })

  it('已经取消的 signal 会报告取消错误', async () => {
    const controller = new AbortController()
    controller.abort()
    const error = await client
      .get('/health', { signal: controller.signal })
      .catch((error: unknown) => error)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ kind: 'canceled' })
    expect(isRequestCanceled(error)).toBe(true)
  })

  it('请求发出后可以通过 AbortSignal 取消', async () => {
    const controller = new AbortController()
    const received = new Promise<void>((resolve) => {
      onSlowRequest = resolve
    })
    const pending = client.get('/slow', { signal: controller.signal })
    const assertion = expect(pending).rejects.toMatchObject({ kind: 'canceled' })
    await received
    controller.abort()
    await assertion
  })
})
