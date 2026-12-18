import { Button, Form, Input } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { ApiError, isRequestCanceled, type LoginInput } from '@/api/index.ts'
import { login } from '@/auth/session.ts'
import AuthLayout from '@/pages/AuthLayout.tsx'
import styles from './AuthLayout.module.css'

function loginError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return '账号或密码错误'
    if (error.status === 400) return '请检查账号和密码后重试'
    if (error.kind !== 'http' || (error.status ?? 0) >= 500) return error.message
  }
  return '登录失败，请稍后重试'
}

export default function LoginPage({ expired }: { expired: boolean }) {
  const pending = useRef<AbortController | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(expired ? '登录已过期，请重新登录' : '')

  useEffect(() => () => pending.current?.abort(), [])

  // 密码只在当前表单和登录请求中使用，避免把它留在业务请求缓存中。
  async function submit(values: LoginInput) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setSubmitting(true)
    setError('')
    try {
      await login(values, controller.signal)
    } catch (cause) {
      if (!controller.signal.aborted && !isRequestCanceled(cause)) setError(loginError(cause))
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setSubmitting(false)
    }
  }

  return (
    <AuthLayout title="欢迎回来" subtitle="请使用员工账号登录星河报销">
      <Form<LoginInput>
        name="login"
        layout="vertical"
        requiredMark={false}
        disabled={submitting}
        aria-busy={submitting}
        onValuesChange={() => setError('')}
        onFinish={submit}
        scrollToFirstError={{ focus: true }}
      >
        <Form.Item
          name="uid"
          label="员工账号"
          rules={[
            { required: true, whitespace: true, message: '请输入员工账号' },
            {
              transform: (value: string) => value?.trim(),
              max: 100,
              message: '员工账号不能超过 100 个字符',
            },
          ]}
        >
          <Input
            size="large"
            placeholder="请输入员工账号"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            prefix={
              <svg className={styles.icon} aria-hidden="true" viewBox="0 0 24 24">
                <circle cx="12" cy="7.5" r="4" />
                <path d="M4.5 21a7.5 7.5 0 0 1 15 0" />
              </svg>
            }
          />
        </Form.Item>
        <Form.Item
          name="password"
          label="密码"
          className={styles.password}
          rules={[{ required: true, message: '请输入密码' }]}
        >
          <Input.Password
            size="large"
            autoComplete="current-password"
            placeholder="请输入密码"
            prefix={
              <svg className={styles.icon} aria-hidden="true" viewBox="0 0 24 24">
                <rect x="4.5" y="10" width="15" height="11" rx="2.5" />
                <path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14.5v2.4" />
              </svg>
            }
          />
        </Form.Item>
        <div className={styles.feedback} role="alert">
          {error}
        </div>
        <Button
          size="large"
          type="primary"
          htmlType="submit"
          block
          loading={submitting}
          autoInsertSpace={false}
        >
          {submitting ? '登录中…' : '登录'}
        </Button>
      </Form>
      <p className={styles.help}>如需开通账号或重置密码，请联系管理员</p>
    </AuthLayout>
  )
}
