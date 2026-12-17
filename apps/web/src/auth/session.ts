import { ApiError, authApi, type LoginResult } from '@/api/index.ts'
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

export function startSession({ accessToken, hasChangedInitialPassword }: LoginResult) {
  getSession()?.end('logout')
  const controller = new AbortController()
  const original = readClaims(accessToken)
  let deadline = original?.expiresAt
  let pending: Promise<void> | undefined
  let refreshFailure: ApiError | undefined

  async function rotate() {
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
      pending = rotate().finally(() => {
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

// 只记本标签页尚未确认退出的状态，避免断网后按 F5 又自动登录。两份凭证都不写入 Web Storage。
const logoutKey = 'xinghe.logoutPending'

function markLogout(pending: boolean) {
  try {
    if (pending) sessionStorage.setItem(logoutKey, '1')
    else sessionStorage.removeItem(logoutKey)
  } catch {
    // 浏览器禁用存储时，当前页仍用 phase 阻止新登录。
  }
}

export async function restoreSession() {
  const { phase } = sessionStore.getState()
  if (phase !== 'initial' && phase !== 'restoreFailed') return
  try {
    if (sessionStorage.getItem(logoutKey)) {
      sessionStore.setState({ phase: 'logoutFailed' })
      return
    }
  } catch {
    // 无法访问本地存储时仍可尝试用 Cookie 恢复。
  }

  sessionStore.setState({ phase: 'restoring' })
  try {
    const result = await authApi.refresh()
    if (sessionStore.getState().phase === 'restoring') startSession(result)
  } catch (error) {
    if (sessionStore.getState().phase !== 'restoring') return
    const anonymous = error instanceof ApiError && error.status === 401
    sessionStore.setState({ phase: anonymous ? 'ready' : 'restoreFailed', expired: false })
  }
}

export async function logout() {
  const { active, phase } = sessionStore.getState()
  if (!active && phase !== 'logoutFailed') return
  markLogout(true)
  sessionStore.setState({ phase: 'loggingOut' })
  active?.end('logout')
  // 先结束本地登录，但要等浏览器处理完旧刷新响应的 Set-Cookie，才能发送退出。
  await active?.pending?.catch(() => {})
  try {
    await authApi.logout()
    markLogout(false)
    sessionStore.setState({ phase: 'ready' })
  } catch {
    sessionStore.setState({ phase: 'logoutFailed' })
  }
}
