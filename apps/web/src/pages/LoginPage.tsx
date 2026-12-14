import { Button, ConfigProvider, Form, Input } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError, authApi, isRequestCanceled, type LoginInput } from '@/api/index.ts'
import { sessionStore } from '@/auth/session.ts'
import styles from './LoginPage.module.css'

function loginError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return '账号或密码错误'
    if (error.status === 400) return '请检查账号和密码后重试'
    if (error.kind !== 'http' || (error.status ?? 0) >= 500) return error.message
  }
  return '登录失败，请稍后重试'
}

export default function LoginPage() {
  const client = useQueryClient()
  const pending = useRef<AbortController | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => () => pending.current?.abort(), [])

  // 密码只在当前表单和登录请求中使用，避免把它留在业务请求缓存中。
  async function submit(values: LoginInput) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setSubmitting(true)
    setError('')
    try {
      const accessToken = await authApi.login(values, { signal: controller.signal })
      if (controller.signal.aborted) return
      client.clear()
      sessionStore.setState({ accessToken })
    } catch (cause) {
      if (!controller.signal.aborted && !isRequestCanceled(cause)) setError(loginError(cause))
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setSubmitting(false)
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.landscape}>
        <div className={styles.brand}>
          <svg aria-hidden="true" viewBox="0 0 40 40" width="38" height="38" fill="currentColor">
            <path d="M20 1C22 14 25 17 38 20C25 22 22 26 20 39C17 26 14 22 1 20C14 17 17 14 20 1Z" />
            <path d="M33 1Q34 6 39 7Q34 8 33 13Q32 8 27 7Q32 6 33 1Z" />
            <ellipse
              cx="20"
              cy="20"
              rx="20"
              ry="7"
              transform="rotate(-38 20 20)"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
          </svg>
          星河报销
        </div>
      </div>

      <section className={styles.panel} aria-labelledby="login-title">
        <div className={styles.content}>
          <h1 id="login-title">欢迎回来</h1>
          <p className={styles.subtitle}>请使用员工账号登录星河报销</p>
          <ConfigProvider
            theme={{
              token: {
                colorPrimary: '#305fea',
                colorBorder: '#d8dfea',
                colorTextPlaceholder: '#929db0',
                controlHeightLG: 48,
                borderRadiusLG: 9,
              },
            }}
          >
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
          </ConfigProvider>
          <p className={styles.help}>如需开通账号或重置密码，请联系管理员</p>
        </div>
      </section>
    </main>
  )
}
