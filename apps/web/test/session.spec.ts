import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, authApi } from '@/api/index.ts'
import {
  changeInitialPassword,
  checkLoginVersion,
  getSession,
  logout,
  restoreSession,
  sessionStore,
  startSession,
} from '@/auth/session.ts'
import { createQueryClient, refetchAfterWrite } from '@/query-client.ts'
import { draftSaveFailure } from '@/features/expense-reports/form-values.ts'

function loginFor(seconds: number, sessionId = 'first', sub = 'employee') {
  const exp = Date.now() / 1000 + seconds
  const accessToken = `header.${Buffer.from(JSON.stringify({ exp, sessionId, sub })).toString('base64url')}.signature`
  return { accessToken, hasChangedInitialPassword: true }
}

describe('恢复登录和凭证轮换', () => {
  const input = { oldPassword: 'initial', newPassword: 'changed' }
  const firstLogin = (seconds: number) => ({
    ...loginFor(seconds),
    hasChangedInitialPassword: false,
  })
  const changed = (sessionId = 'new', employee = 'employee') => ({
    ...loginFor(60, sessionId, employee),
    hasChangedInitialPassword: true as const,
  })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-14T00:00:00Z'))
    sessionStore.setState(sessionStore.getInitialState(), true)
    const storage = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    })
  })

  afterEach(() => {
    getSession()?.end('logout')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('启动恢复只发一次请求，结果返回前不开放业务页面', async () => {
    const refresh = vi.spyOn(authApi, 'refresh').mockResolvedValue({
      ...loginFor(60),
      hasChangedInitialPassword: false,
    })
    const restore = restoreSession()
    expect(sessionStore.getState().phase).toBe('restoring')
    expect(getSession()).toBeNull()
    await Promise.all([restore, restoreSession()])
    expect(refresh.mock.calls.length).toBe(1)
    expect(sessionStore.getState().phase).toBe('ready')
    expect(getSession()?.hasChangedInitialPassword).toBe(false)
  })

  it('同一会话续期时同步改密状态并通知订阅方', async () => {
    startSession({ ...loginFor(5), hasChangedInitialPassword: false })
    const session = getSession()!
    expect(session.hasChangedInitialPassword).toBe(false)
    const statuses: boolean[] = []
    const unsubscribe = sessionStore.subscribe(({ active }) => {
      if (active) statuses.push(active.hasChangedInitialPassword)
    })
    try {
      vi.spyOn(authApi, 'refresh').mockResolvedValue(loginFor(60))
      await session.renew()
      expect(getSession() === session).toBe(true)
      expect(session.hasChangedInitialPassword).toBe(true)
      expect(statuses).toEqual([true])
    } finally {
      unsubscribe()
    }
  })

  it('改密等待同一份续期，连续提交只发一次，成功后切换到本人新会话', async () => {
    startSession(firstLogin(0))
    const old = getSession()!
    let finish!: (result: ReturnType<typeof firstLogin>) => void
    const refresh = vi.spyOn(authApi, 'refresh').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const change = vi.spyOn(authApi, 'changePassword').mockResolvedValue(changed())
    const requests = [old.renew(), changeInitialPassword(input), changeInitialPassword(input)]
    await Promise.resolve()
    expect(refresh.mock.calls.length).toBe(1)
    expect(change.mock.calls.length).toBe(0)
    finish(firstLogin(60))
    await Promise.all(requests)
    expect(refresh.mock.calls.length).toBe(1)
    expect(change.mock.calls.length).toBe(1)
    expect(old.signal.aborted).toBe(true)
    expect(getSession()?.hasChangedInitialPassword).toBe(true)
    expect(getSession()?.accessToken === changed().accessToken).toBe(true)
    await changeInitialPassword(input)
    expect(change.mock.calls.length).toBe(1)
  })

  it('改密已开始时，排队的旧续期不能再使用改密后的 Cookie', async () => {
    startSession(firstLogin(60))
    const old = getSession()!
    const refresh = vi.spyOn(authApi, 'refresh')
    vi.spyOn(authApi, 'changePassword').mockResolvedValue(changed())
    await Promise.all([changeInitialPassword(input), old.renew()])
    expect(refresh.mock.calls.length).toBe(0)
    expect(getSession()?.hasChangedInitialPassword).toBe(true)
  })

  it('改密响应到达前旧登录已经失效，不能用旧结果覆盖新登录', async () => {
    startSession(firstLogin(60))
    const next = loginFor(120, 'other', 'another-employee')
    vi.spyOn(authApi, 'changePassword').mockImplementationOnce(async () => {
      startSession(next)
      return changed()
    })
    await changeInitialPassword(input)
    expect(getSession()?.accessToken === next.accessToken).toBe(true)
  })

  it('改密前已到期先续期，发现已改密时不再提交表单', async () => {
    startSession(firstLogin(0))
    const refresh = vi.spyOn(authApi, 'refresh').mockResolvedValue(loginFor(60))
    const change = vi.spyOn(authApi, 'changePassword')
    await changeInitialPassword(input)
    expect(refresh.mock.calls.length).toBe(1)
    expect(change.mock.calls.length).toBe(0)
    expect(getSession()?.hasChangedInitialPassword).toBe(true)
  })

  it.each([
    ['first', 'employee'],
    ['new', 'other'],
  ])('改密返回旧会话或其他员工时不放行业务页面（用例 %#）', async (id, employee) => {
    startSession(firstLogin(60))
    vi.spyOn(authApi, 'changePassword').mockResolvedValue(changed(id, employee))
    await expect(changeInitialPassword(input)).rejects.toMatchObject({ kind: 'invalid-response' })
    expect(getSession()?.hasChangedInitialPassword).toBe(false)
  })

  it('改密收到 401 只恢复登录，员工手动重试后才重新提交', async () => {
    startSession(firstLogin(60))
    const refresh = vi.spyOn(authApi, 'refresh').mockResolvedValue(firstLogin(120))
    const change = vi
      .spyOn(authApi, 'changePassword')
      .mockRejectedValueOnce(new ApiError('请重新登录', { kind: 'http', status: 401 }))
      .mockResolvedValueOnce(changed())
    await expect(changeInitialPassword(input)).rejects.toMatchObject({ status: 401 })
    expect(refresh.mock.calls.length).toBe(1)
    expect(change.mock.calls.length).toBe(1)
    expect(getSession()?.hasChangedInitialPassword).toBe(false)
    await changeInitialPassword(input)
    expect(change.mock.calls.length).toBe(2)
    expect(getSession()?.hasChangedInitialPassword).toBe(true)
  })

  it.each(['network', 'timeout', 'invalid-response'] as const)(
    '改密结果不确定时保留表单，不自动重发（%s）',
    async (kind) => {
      startSession(firstLogin(60))
      const session = getSession()
      const change = vi
        .spyOn(authApi, 'changePassword')
        .mockRejectedValue(new ApiError('未知', { kind }))
      const refresh = vi.spyOn(authApi, 'refresh')
      await expect(changeInitialPassword(input)).rejects.toMatchObject({ kind })
      expect(session === getSession()).toBe(true)
      expect(change.mock.calls.length).toBe(1)
      expect(refresh.mock.calls.length).toBe(0)
    },
  )

  it('别的标签页已更换登录，待提交的旧表单失效', async () => {
    let version = 'first'
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', { getItem: () => version })
    const change = vi.spyOn(authApi, 'changePassword')
    startSession(firstLogin(60))
    version = 'next'
    checkLoginVersion()
    await changeInitialPassword(input)
    expect(change.mock.calls.length).toBe(0)
    expect(getSession()).toBeNull()
  })

  it('退出失败后刷新再重试，不得退出其他标签页的新登录', async () => {
    let version = 'first'
    vi.stubGlobal('window', {})
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('localStorage', { getItem: () => version })
    const end = vi.spyOn(authApi, 'logout').mockRejectedValue(new Error())
    startSession(firstLogin(60))
    await logout()
    expect(sessionStore.getState().phase).toBe('logoutFailed')
    version = 'next'
    sessionStore.setState(sessionStore.getInitialState(), true)
    await restoreSession()
    await logout()
    expect(end.mock.calls.length).toBe(1)
    expect(sessionStore.getState().phase).toBe('ready')
  })

  it('首次恢复收到 401 时安静回登录页', async () => {
    vi.spyOn(authApi, 'refresh').mockRejectedValue(
      new ApiError('未登录', { kind: 'http', status: 401 }),
    )
    await restoreSession()
    expect(sessionStore.getState()).toEqual({ phase: 'ready', active: null, expired: false })
  })

  it.each([
    new ApiError('断网', { kind: 'network' }),
    new ApiError('暂时不可用', { kind: 'http', status: 503 }),
    new ApiError('超时', { kind: 'timeout' }),
  ])('恢复遇到 $kind 时允许重试，登录中续期失败保留表单且不触发自动回读', async (error) => {
    const refresh = vi
      .spyOn(authApi, 'refresh')
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(loginFor(60))
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(loginFor(120))
    await restoreSession()
    expect(sessionStore.getState().phase).toBe('restoreFailed')
    await restoreSession()
    const session = getSession()!
    const client = createQueryClient()
    const query = client.fetchQuery({ queryKey: ['list'], queryFn: () => session.renew() })
    await expect(query).rejects.toMatchObject({ kind: 'refresh' })
    const failure = client.getQueryState(['list'])?.error
    expect(refetchAfterWrite(failure!)).toBe('none')
    expect(refetchAfterWrite(error)).toBe('active')
    expect(getSession() === session).toBe(true)
    expect(session.needsRefresh()).toBe(true)
    await expect(session.renew(session.accessToken)).rejects.toBe(failure)
    expect(refresh.mock.calls.length).toBe(3)
    await session.renew()
    expect(session.needsRefresh()).toBe(false)
    client.clear()
  })

  it('闲置到期保留表单，下一次操作续期后沿用原登录和取消信号', async () => {
    const refresh = vi.spyOn(authApi, 'refresh').mockResolvedValue(loginFor(60))
    startSession(loginFor(5))
    const session = getSession()!
    const previous = session.accessToken
    vi.advanceTimersByTime(4999)
    expect(session.needsRefresh()).toBe(false)
    vi.advanceTimersByTime(1)
    expect(session.needsRefresh()).toBe(true)
    expect(refresh.mock.calls.length).toBe(0)
    await session.renew()
    expect(getSession() === session).toBe(true)
    expect(session.signal.aborted).toBe(false)
    expect(session.accessToken !== previous).toBe(true)
    expect(session.needsRefresh()).toBe(false)
  })

  it('退出立刻取消旧业务请求，等在途刷新结束再清 Cookie，刷新不能恢复旧登录', async () => {
    let finish!: (result: ReturnType<typeof loginFor>) => void
    const request = vi.spyOn(authApi, 'refresh').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const end = vi.spyOn(authApi, 'logout').mockResolvedValue(null)
    startSession(loginFor(5))
    const session = getSession()!
    const refresh = session.renew()
    await Promise.resolve()
    expect(request.mock.calls.length).toBe(1)
    const exiting = logout()
    await logout()
    expect(getSession()).toBeNull()
    expect(session.signal.aborted).toBe(true)
    expect(sessionStore.getState().phase).toBe('loggingOut')
    expect(end.mock.calls.length).toBe(0)
    finish(loginFor(30))
    await Promise.all([exiting, refresh])
    expect(end.mock.calls.length).toBe(1)
    expect(sessionStore.getState()).toEqual({ active: null, phase: 'ready', expired: false })
  })

  it('退出失败后按 F5 也不能恢复旧身份，重试退出成功才可登录', async () => {
    const end = vi
      .spyOn(authApi, 'logout')
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(null)
    const refresh = vi.spyOn(authApi, 'refresh')
    startSession(loginFor(5))
    await logout()
    expect(sessionStore.getState().phase).toBe('logoutFailed')
    sessionStore.setState(sessionStore.getInitialState(), true)
    await restoreSession()
    expect(refresh.mock.calls.length).toBe(0)
    expect(sessionStore.getState().phase).toBe('logoutFailed')
    await logout()
    expect(end.mock.calls.length).toBe(2)
    expect(sessionStore.getState()).toEqual({ active: null, phase: 'ready', expired: false })
  })

  it.each(['成功', '401'])('旧续期迟到返回%s也不能覆盖下一次登录', async (result) => {
    const refresh = vi.spyOn(authApi, 'refresh')
    if (result === '成功') refresh.mockResolvedValue(loginFor(40))
    else refresh.mockRejectedValue(new ApiError('过期', { kind: 'http', status: 401 }))
    startSession(loginFor(5))
    const previous = getSession()!
    const pending = previous.renew()
    await Promise.resolve()
    expect(refresh.mock.calls.length).toBe(1)
    startSession({ ...loginFor(5, 'new'), hasChangedInitialPassword: false })
    const current = getSession()!
    await pending
    previous.end('expired')
    expect(previous.signal.aborted).toBe(true)
    expect(getSession() === current).toBe(true)
    expect(current.hasChangedInitialPassword).toBe(false)
    expect(current.signal.aborted).toBe(false)
    expect(sessionStore.getState().expired).toBe(false)
  })

  it.each([
    ['other', 'employee'],
    ['first', 'other'],
  ])('Cookie 所属登录或员工变化时终止旧操作（用例 %#）', async (id, sub) => {
    vi.spyOn(authApi, 'refresh').mockResolvedValue(loginFor(30, id, sub))
    startSession(loginFor(5))
    const session = getSession()!
    await session.renew()
    expect(session.signal.aborted).toBe(true)
    expect(getSession()).toBeNull()
  })

  it('多个同时返回的过期通知只结束一次登录', () => {
    startSession({ accessToken: 'opaque', hasChangedInitialPassword: true })
    const session = getSession()!
    const changed = vi.fn()
    const unsubscribe = sessionStore.subscribe(changed)
    session.end('expired')
    session.end('expired')
    unsubscribe()
    expect(changed).toHaveBeenCalledTimes(1)
    expect(sessionStore.getState().expired).toBe(true)
  })

  it('保存结果未知时提示核对列表，续期失败或权限不足时明确说明', () => {
    for (const kind of ['network', 'timeout', 'invalid-response'] as const) {
      expect(draftSaveFailure(new ApiError('失败', { kind }))).toContain('先核对报销单列表')
    }
    expect(draftSaveFailure(new ApiError('无权操作', { kind: 'http', status: 403 }))).toBe(
      '无权操作',
    )
    expect(draftSaveFailure(new ApiError('续期失败', { kind: 'refresh' }))).toBe('续期失败')
  })
})
