let localQueue = Promise.resolve()

// 同源标签页共用一个刷新 Cookie。等待响应结束后再放行下一次写入，避免旧续期覆盖改密结果。
export function withCookieLock<T>(operation: () => Promise<T>): Promise<T> {
  if ('window' in globalThis && navigator.locks) {
    return navigator.locks.request('xinghe.auth-cookie', operation)
  }
  // 不支持 Web Locks 时仍然串行处理当前页的操作，失败也要放行后面的请求。
  const current = localQueue.then(operation)
  localQueue = current.then(
    () => {},
    () => {},
  )
  return current
}

// 只共享一个随机版本号。普通续期沿用原版本，换人、改密或退出才通知其他标签页。
export const versionKey = 'xinghe.loginVersion'

export function cookieVersion() {
  try {
    return 'window' in globalThis ? (localStorage.getItem(versionKey) ?? '') : ''
  } catch {
    return ''
  }
}

export function replaceCookieVersion() {
  try {
    if ('window' in globalThis) localStorage.setItem(versionKey, crypto.randomUUID())
  } catch {
    // 禁用存储时仍由后端核验会话，续期也会复核员工和会话是否一致。
  }
}
