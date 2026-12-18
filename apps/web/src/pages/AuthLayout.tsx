import { ConfigProvider } from 'antd'
import type { ReactNode } from 'react'
import styles from './AuthLayout.module.css'

interface AuthLayoutProps {
  title: string
  subtitle: string
  children: ReactNode
}

export default function AuthLayout({ title, subtitle, children }: AuthLayoutProps) {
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

      <section className={styles.panel} aria-labelledby="auth-title">
        <div className={styles.content}>
          <h1 id="auth-title">{title}</h1>
          <p className={styles.subtitle}>{subtitle}</p>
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
            {children}
          </ConfigProvider>
        </div>
      </section>
    </main>
  )
}
