import {
  ApiError,
  authApi,
  type ChangePasswordInput,
  type LoginInput,
  type LoginResult,
} from '@/api/index.ts'
import { cookieVersion, replaceCookieVersion, withCookieLock } from '@/auth/cookie.ts'
import { getSession, sessionStore, type Session } from '@/auth/store.ts'

export { getSession, sessionStore }

// 仅用来判断何时续期和避免跨账号重放。凭证真伪和访问权限由服务端判断。
function readClaims(token: string) {
  try {
    const payload = token.split('.')[1]
    const { exp, sub, sessionId } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
    return {
      expiresAt:
        typeof exp === 'number' && Number.isSafeInteger(exp * 1000) ? exp * 1000 : undefined,
      employee: typeof sub === 'string' ? sub : undefined,
      session: typeof sessionId === 'string' ? sessionId : undefined,
    }
  } catch {
    // 无法读取时间时，仍可根据守卫的 401 续期。
    return undefined
  }
}

let nextId = 0
let version = ''

export function checkLoginVersion() {
  if (version !== cookieVersion()) getSession()?.end('expired')
}

export function login(input: LoginInput, signal: AbortSignal) {
  return withCookieLock(async () => {
    const result = await authApi.login(input, { signal })
    if (signal.aborted) return
    replaceCookieVersion()
    startSession(result)
  })
}

export function startSession({ accessToken, hasChangedInitialPassword }: LoginResult) {
  getSession()?.end('logout')
  version = cookieVersion()
  const controller = new AbortController()
  const original = readClaims(accessToken)
  let deadline = original?.expiresAt
  let pending: Promise<void> | undefined
  let refreshFailure: ApiError | undefined

  async function rotate() {
    checkLoginVersion()
    if (getSession() !== session) return
    try {
      const next = await authApi.refresh()
      if (getSession() !== session) return
      const claims = readClaims(next.accessToken)
      // 另一标签页可能已更换 Cookie，不能把旧表单提交到另一人或另一次登录。
      if (original?.session !== claims?.session || original?.employee !== claims?.employee) {
        session.end('expired')
        return
      }
      accessToken = next.accessToken
      deadline = claims?.expiresAt
      if (hasChangedInitialPassword !== next.hasChangedInitialPassword) {
        hasChangedInitialPassword = next.hasChangedInitialPassword
        // 通知订阅改密状态的页面，同时沿用当前会话和请求取消信号。
        sessionStore.setState({ active: session })
      }
    } catch (error) {
      if (getSession() !== session) return
      if (error instanceof ApiError && error.status === 401) {
        session.end('expired')
        throw error
      }
      // 保留表单。下次操作先重试续期，避免外层查询把本次失败当成普通网络错误自动重发。
      refreshFailure = new ApiError('登录续期失败，请稍后重试', { kind: 'refresh' })
      throw refreshFailure
    }
  }

  // 续期保持对象、取消信号和布局的 key 不变，避免卸载正在填写的表单。
  const session: Session = {
    id: ++nextId,
    signal: controller.signal,
    get accessToken() {
      return accessToken
    },
    get hasChangedInitialPassword() {
      return hasChangedInitialPassword
    },
    get pending() {
      return pending
    },
    requirePasswordChange() {
      if (getSession() !== session || !hasChangedInitialPassword) return
      hasChangedInitialPassword = false
      sessionStore.setState({ active: session })
    },
    needsRefresh: () =>
      !!pending || !!refreshFailure || (deadline !== undefined && deadline <= Date.now()),
    renew(rejectedToken) {
      if (getSession() !== session) return Promise.resolve()
      if (pending) return pending
      // 同一批请求的 401 可能迟到。成功时复用新凭证，失败时等下一次新操作再试。
      if (rejectedToken !== undefined) {
        if (refreshFailure) return Promise.reject(refreshFailure)
        if (rejectedToken !== accessToken) return Promise.resolve()
      }
      refreshFailure = undefined
      pending = withCookieLock(rotate).finally(() => {
        pending = undefined
      })
      return pending
    },
    end(reason) {
      if (getSession() !== session) return
      sessionStore.setState({ active: null, expired: reason === 'expired' })
      controller.abort()
    },
  }
  sessionStore.setState({ active: session, expired: false, phase: 'ready' })
}

let changing: Promise<void> | undefined

async function submitPassword(active: Session, input: ChangePasswordInput) {
  // 在锁外等已有续期。进入锁后只发送一次改密请求，结果未知时不能自动重交。
  if (active.needsRefresh()) await active.renew()
  await withCookieLock(async () => {
    checkLoginVersion()
    if (getSession() !== active || active.hasChangedInitialPassword) return
    const before = readClaims(active.accessToken)
    const result = await authApi.changePassword(input)
    if (getSession() !== active) return
    const after = readClaims(result.accessToken)
    if (
      !before?.employee ||
      !before.session ||
      after?.employee !== before.employee ||
      !after.session ||
      after.session === before.session
    ) {
      throw new ApiError('无法确认改密后的登录状态', { kind: 'invalid-response' })
    }
    replaceCookieVersion()
    startSession(result)
  })
}

export function changeInitialPassword(input: ChangePasswordInput) {
  const active = getSession()
  if (!active || active.hasChangedInitialPassword) return Promise.resolve()
  if (changing) return changing
  changing = submitPassword(active, input)
    .catch(async (error: unknown) => {
      // 提交瞬间凭证可能正好过期。仅恢复登录，让用户决定是否重新提交。
      if (getSession() === active && error instanceof ApiError && error.status === 401) {
        await active.renew()
      }
      throw error
    })
    .finally(() => {
      changing = undefined
    })
  return changing
}

// 只记本标签页尚未确认退出的状态，避免断网后按 F5 又自动登录。两份凭证都不写入 Web Storage。
const logoutKey = 'xinghe.logoutPending'

function markLogout(previous: string | null) {
  try {
    if (previous !== null) sessionStorage.setItem(logoutKey, previous || '1')
    else sessionStorage.removeItem(logoutKey)
  } catch {
    // 浏览器禁用存储时，当前页仍用 phase 阻止新登录。
  }
}

export async function restoreSession() {
  const { phase } = sessionStore.getState()
  if (phase !== 'initial' && phase !== 'restoreFailed') return
  try {
    const previous = sessionStorage.getItem(logoutKey)
    if (previous) {
      // 旧版的标记只有 1。重试退出前仍要防止清除其他标签页新登录的 Cookie。
      version = previous === '1' ? '' : previous
      sessionStore.setState({ phase: 'logoutFailed' })
      return
    }
  } catch {
    // 无法访问本地存储时仍可尝试用 Cookie 恢复。
  }

  sessionStore.setState({ phase: 'restoring' })
  try {
    await withCookieLock(async () => {
      const result = await authApi.refresh()
      if (sessionStore.getState().phase === 'restoring') startSession(result)
    })
  } catch (error) {
    if (sessionStore.getState().phase !== 'restoring') return
    const anonymous = error instanceof ApiError && error.status === 401
    sessionStore.setState({ phase: anonymous ? 'ready' : 'restoreFailed', expired: false })
  }
}

export async function logout() {
  if (changing) await changing.catch(() => {})
  const { active, phase } = sessionStore.getState()
  if (!active && phase !== 'logoutFailed') return
  const previous = version
  markLogout(previous)
  sessionStore.setState({ phase: 'loggingOut' })
  active?.end('logout')
  // 先结束本地登录，但要等浏览器处理完旧刷新响应的 Set-Cookie，才能发送退出。
  await active?.pending?.catch(() => {})
  try {
    await withCookieLock(async () => {
      if (cookieVersion() !== previous) return
      await authApi.logout()
      replaceCookieVersion()
    })
    markLogout(null)
    sessionStore.setState({ phase: 'ready' })
  } catch {
    sessionStore.setState({ phase: 'logoutFailed' })
  }
}
