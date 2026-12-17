import { useEffect, useState } from 'react'
import { Badge, Button } from 'antd'
import { ApiError, healthApi, isRequestCanceled } from '@/api/index.ts'

type ConnectionStatus = 'checking' | 'online' | 'offline' | 'unknown'

// 每种状态对应的圆点颜色和文字
const statusView = {
  checking: { badge: 'processing', text: '正在连接 API…' },
  online: { badge: 'success', text: 'API 已连接' },
  offline: { badge: 'error', text: 'API 不可用' },
  unknown: { badge: 'warning', text: 'API 状态待确认' },
} as const

export default function ApiStatus() {
  const [status, setStatus] = useState<ConnectionStatus>('checking')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    async function check() {
      try {
        const health = await healthApi.get({ signal: controller.signal })
        if (!controller.signal.aborted) setStatus(health.status === 'ok' ? 'online' : 'offline')
      } catch (error) {
        // 退出或卸载会取消请求，不表示服务离线。
        if (controller.signal.aborted || isRequestCanceled(error)) return
        // 续期未成功时还没有完成健康检查，允许单独重试。
        setStatus(error instanceof ApiError && error.kind === 'refresh' ? 'unknown' : 'offline')
      }
    }

    void check()
    return () => controller.abort()
  }, [attempt])

  const view = statusView[status]
  // role="status"：文字变化时，读屏软件会播报新的状态
  return (
    <span role="status">
      <Badge status={view.badge} text={view.text} />
      {(status === 'offline' || status === 'unknown') && (
        <Button
          type="link"
          size="small"
          onClick={() => {
            setStatus('checking')
            setAttempt((value) => value + 1)
          }}
        >
          重试连接
        </Button>
      )}
    </span>
  )
}
