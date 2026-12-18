import { createStore } from 'zustand/vanilla'

// HTTP 层只读取当前登录。发起续期和处理页面状态的逻辑在 session.ts 中。
export interface Session {
  readonly id: number
  readonly accessToken: string
  readonly hasChangedInitialPassword: boolean
  readonly signal: AbortSignal
  readonly pending: Promise<void> | undefined
  requirePasswordChange: () => void
  needsRefresh: () => boolean
  renew: (rejectedToken?: string) => Promise<void>
  end: (reason: 'logout' | 'expired') => void
}

interface LoginState {
  active: Session | null
  expired: boolean
  phase: 'initial' | 'restoring' | 'restoreFailed' | 'ready' | 'loggingOut' | 'logoutFailed'
}

export const sessionStore = createStore<LoginState>(() => ({
  active: null,
  expired: false,
  phase: 'initial',
}))

export function getSession() {
  return sessionStore.getState().active
}
