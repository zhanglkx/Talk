import { Button, Form, Input } from 'antd'
import { useRef, useState } from 'react'
import { ApiError, isRequestCanceled, type ChangePasswordInput } from '@/api/index.ts'
import { newPasswordError, passwordChecks } from '@/auth/password.ts'
import { changeInitialPassword, getSession, logout } from '@/auth/session.ts'
import AuthLayout from '@/pages/AuthLayout.tsx'
import styles from './AuthLayout.module.css'

type PasswordForm = ChangePasswordInput & { confirmation: string }

function PasswordRules() {
  const value = Form.useWatch<string>('newPassword') ?? ''
  return (
    <ul className={styles.rules} aria-label="新密码要求" id="password-rules">
      {passwordChecks(value).map(({ label, met }) => (
        <li key={label} className={met ? styles.met : undefined}>
          <svg
            width="15"
            height="15"
            viewBox="0 0 16 16"
            role="img"
            aria-label={met ? '已满足' : '未满足'}
          >
            <circle
              cx="8"
              cy="8"
              r="6.5"
              stroke="currentColor"
              fill={met ? 'currentColor' : 'none'}
            />
            {met && (
              <path
                d="m4.5 8 2.3 2.4 4.7-5"
                fill="none"
                stroke="white"
                strokeWidth="1.65"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </svg>
          {label}
        </li>
      ))}
    </ul>
  )
}

export default function ChangePasswordPage() {
  const [form] = Form.useForm<PasswordForm>()
  const pending = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function submit({ oldPassword, newPassword }: PasswordForm) {
    const active = getSession()
    if (!active || pending.current) return
    pending.current = true
    setSubmitting(true)
    setError('')
    try {
      await changeInitialPassword({ oldPassword, newPassword })
    } catch (cause) {
      if (active !== getSession() || isRequestCanceled(cause)) return
      if (cause instanceof ApiError) {
        if (cause.status === 400 && cause.fieldErrors) {
          const fields = cause.fieldErrors.flatMap<{
            name: keyof ChangePasswordInput
            errors: string[]
          }>(({ path, message }) => {
            const [name] = path
            return name === 'newPassword' || name === 'oldPassword'
              ? [{ name, errors: [message] }]
              : []
          })
          if (fields.length) {
            form.setFields(fields)
            // 请求期间输入框被禁用，等表单恢复可编辑后再定位错误。
            requestAnimationFrame(() => {
              if (active === getSession() && !pending.current) form.focusField(fields[0].name)
            })
            return
          }
        }
        if (cause.status === 401) return setError('登录已续期，请重新提交。')
        if (cause.status === 409) return setError('已完成首次改密，请刷新页面。')
        if (cause.kind === 'refresh' || cause.kind === 'http') return setError(cause.message)
      }
      setError('暂时无法确认修改结果，请先刷新页面，确认是否需要重试。')
    } finally {
      pending.current = false
      if (active === getSession()) setSubmitting(false)
    }
  }

  return (
    <AuthLayout title="修改初始密码" subtitle="设置新密码后，其他设备需重新登录。">
      <Form<PasswordForm>
        form={form}
        name="changePassword"
        layout="vertical"
        requiredMark={false}
        disabled={submitting}
        aria-busy={submitting}
        scrollToFirstError={{ focus: true }}
        onValuesChange={() => setError('')}
        onFinish={submit}
      >
        <Form.Item
          name="oldPassword"
          label="原密码"
          rules={[{ required: true, message: '请输入原密码' }]}
        >
          <Input.Password
            size="large"
            autoComplete="current-password"
            placeholder="请输入初始密码"
          />
        </Form.Item>
        <Form.Item
          name="newPassword"
          label="新密码"
          dependencies={['oldPassword']}
          extra={<PasswordRules />}
          rules={[
            ({ getFieldValue }) => ({
              async validator(_, value) {
                const reason = newPasswordError(value, getFieldValue('oldPassword'))
                if (reason) throw new Error(reason)
              },
            }),
          ]}
          validateTrigger="onBlur"
        >
          <Input.Password
            size="large"
            autoComplete="new-password"
            placeholder="请输入新密码"
            aria-describedby="password-rules"
          />
        </Form.Item>
        <Form.Item
          name="confirmation"
          label="确认新密码"
          className={styles.password}
          dependencies={['newPassword']}
          validateTrigger="onBlur"
          rules={[
            ({ getFieldValue }) => ({
              async validator(_, value) {
                if (!value) throw new Error('请再次输入新密码')
                if (value !== getFieldValue('newPassword'))
                  throw new Error('两次输入的新密码不一致')
              },
            }),
          ]}
        >
          <Input.Password size="large" autoComplete="new-password" placeholder="请再次输入新密码" />
        </Form.Item>
        <div className={styles.feedback} role="alert">
          {error}
        </div>
        <Button type="primary" size="large" htmlType="submit" block loading={submitting}>
          {submitting ? '正在修改…' : '确认修改'}
        </Button>
        <div className={styles.exit}>
          <Button type="link" size="middle" onClick={() => void logout()}>
            退出登录
          </Button>
        </div>
      </Form>
    </AuthLayout>
  )
}
