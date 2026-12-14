import { createStore } from 'zustand/vanilla'

// 页面和 HTTP 客户端共享这一份内存状态。刷新页面后需重新登录。
export const sessionStore = createStore<{ accessToken: string | null }>(() => ({
  accessToken: null,
}))
