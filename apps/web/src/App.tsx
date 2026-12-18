import { lazy, Suspense } from 'react'
import { App as AntdApp, Button, ConfigProvider, Result, Spin } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { Navigate, Route, Routes } from 'react-router'
import { useStore } from 'zustand'
import { logout, restoreSession, sessionStore } from '@/auth/session.ts'
import LoginPage from '@/pages/LoginPage.tsx'

// 打开登录页时，无需同时下载报销列表、编辑表单和类型管理页面。
const AppLayout = lazy(() => import('@/layouts/AppLayout.tsx'))
const ChangePasswordPage = lazy(() => import('@/pages/ChangePasswordPage.tsx'))
const ExpenseReportsPage = lazy(() => import('@/pages/ExpenseReportsPage.tsx'))
const ExpenseReportDetailPage = lazy(() => import('@/pages/ExpenseReportDetailPage.tsx'))
const ExpenseReportFormPage = lazy(() => import('@/pages/ExpenseReportFormPage.tsx'))
const ExpenseTypesPage = lazy(() => import('@/pages/ExpenseTypesPage.tsx'))

function SessionRoutes() {
  const { active, expired, phase } = useStore(sessionStore)
  if (phase === 'restoreFailed' || phase === 'logoutFailed') {
    const exiting = phase === 'logoutFailed'
    return (
      <Result
        status="warning"
        title={exiting ? '尚未确认退出登录' : '暂时无法恢复登录'}
        subTitle={exiting ? '请检查网络后重试，退出成功后再切换账号。' : '请检查网络后重试。'}
        extra={
          <Button type="primary" onClick={() => void (exiting ? logout() : restoreSession())}>
            {exiting ? '重试退出' : '重试'}
          </Button>
        }
      />
    )
  }
  if (phase !== 'ready') {
    return <Spin fullscreen tip={phase === 'loggingOut' ? '正在退出登录…' : '正在恢复登录…'} />
  }

  // 在挂载业务布局前分流，避免顶栏和草稿列表提前请求数据。
  if (active && !active.hasChangedInitialPassword) {
    return (
      <Suspense fallback={<Spin fullscreen tip="正在加载…" />}>
        <Routes>
          <Route path="/change-password" element={<ChangePasswordPage key={active.id} />} />
          <Route path="*" element={<Navigate to="/change-password" replace />} />
        </Routes>
      </Suspense>
    )
  }

  return (
    <AntdApp key={active?.id ?? (expired ? 'expired' : 'login')} component={false}>
      <Routes>
        <Route
          path="/login"
          element={
            active ? <Navigate to="/expense-reports" replace /> : <LoginPage expired={expired} />
          }
        />
        <Route
          path="/change-password"
          element={<Navigate to={active ? '/expense-reports' : '/login'} replace />}
        />
        <Route
          path="/"
          element={
            active ? (
              <Suspense fallback={<Spin fullscreen tip="正在加载…" />}>
                <AppLayout />
              </Suspense>
            ) : (
              <Navigate to="/login" replace />
            )
          }
        >
          <Route index element={<Navigate to="/expense-reports" replace />} />
          <Route path="expense-reports" element={<ExpenseReportsPage />} />
          <Route path="expense-reports/new" element={<ExpenseReportFormPage />} />
          <Route path="expense-reports/:id" element={<ExpenseReportDetailPage />} />
          <Route path="expense-reports/:id/edit" element={<ExpenseReportFormPage />} />
          <Route path="expense-types" element={<ExpenseTypesPage />} />
          <Route
            path="*"
            element={<Result status="404" title="404" subTitle="页面不存在，请从左侧菜单进入。" />}
          />
        </Route>
      </Routes>
    </AntdApp>
  )
}

export default function App() {
  return (
    <ConfigProvider locale={zhCN}>
      <SessionRoutes />
    </ConfigProvider>
  )
}
