import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getSession, sessionStore, startSession } from '@/auth/session.ts'

// 模拟 JWT 的时间字段。前端不负责签名或校验身份。
function tokenFor(seconds: number) {
  const exp = Date.now() / 1000 + seconds
  return `header.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.signature`
}

describe('员工登录状态', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-14T00:00:00Z'))
  })

  afterEach(() => {
    getSession()?.end('logout')
    vi.useRealTimers()
  })

  it('页面没有发请求时，到期也会清除登录并取消在途请求', () => {
    startSession(tokenFor(5))
    const signal = getSession()?.signal
    vi.advanceTimersByTime(4999)
    expect(signal?.aborted).toBe(false)
    vi.advanceTimersByTime(1)
    expect(signal?.aborted).toBe(true)
    expect(getSession()).toBeNull()
    expect(sessionStore.getState().expired).toBe(true)
  })

  it('主动退出清除定时器，旧的过期通知不能影响同一员工的下一次登录', () => {
    const token = tokenFor(5)
    startSession(token)
    const previous = getSession()!
    previous.end('logout')
    expect(vi.getTimerCount()).toBe(0)
    expect(sessionStore.getState().expired).toBe(false)
    startSession(token)
    previous.end('expired')
    expect(getSession()?.signal.aborted).toBe(false)
    expect(sessionStore.getState().expired).toBe(false)
  })

  it('多个同时返回的过期通知只结束一次登录', () => {
    startSession('opaque')
    const session = getSession()!
    const changed = vi.fn()
    const unsubscribe = sessionStore.subscribe(changed)
    session.end('expired')
    session.end('expired')
    unsubscribe()
    expect(changed).toHaveBeenCalledTimes(1)
    expect(sessionStore.getState().expired).toBe(true)
  })
})
