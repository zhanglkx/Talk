import { createStore } from 'zustand/vanilla'

interface Session {
  id: number
  accessToken: string
  signal: AbortSignal
  end: (reason: 'logout' | 'expired') => void
}

// 页面和 HTTP 客户端只共享内存状态。刷新后需重新登录。
export const sessionStore = createStore<{ active: Session | null; expired: boolean }>(() => ({
  active: null,
  expired: false,
}))

export function getSession() {
  return sessionStore.getState().active
}

// 只用 exp 安排闲置页面的过期提醒。身份和有效期仍由服务端校验。
function expiresAt(token: string) {
  try {
    const payload = token.split('.')[1]
    const { exp } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
    if (typeof exp === 'number' && Number.isSafeInteger(exp * 1000)) return exp * 1000
  } catch {
    // 读不到时间时，仍由受保护请求的 401 结束登录。
  }
}

let nextId = 0

export function startSession(accessToken: string) {
  getSession()?.end('logout')
  const controller = new AbortController()
  const deadline = expiresAt(accessToken)
  let timer: ReturnType<typeof setTimeout> | undefined
  const session: Session = {
    id: ++nextId,
    accessToken,
    signal: controller.signal,
    end(reason) {
      // 同一员工快速重登时，凭证字符串可能相同。旧请求只能结束它自己所属的那次登录。
      if (getSession() !== session) return
      clearTimeout(timer)
      sessionStore.setState({ active: null, expired: reason === 'expired' })
      controller.abort()
    },
  }
  sessionStore.setState({ active: session, expired: false })

  function checkExpiry() {
    if (deadline === undefined) return
    const remaining = deadline - Date.now()
    if (remaining <= 0) session.end('expired')
    else timer = setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647))
  }
  checkExpiry()
}
