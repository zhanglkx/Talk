import { lazy, Suspense } from 'react'
import { App as AntdApp, ConfigProvider, Result, Spin } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { Navigate, Route, Routes } from 'react-router'
import { useStore } from 'zustand'
import { sessionStore } from '@/auth/session.ts'
import LoginPage from '@/pages/LoginPage.tsx'

// 打开登录页时，无需同时下载报销列表、编辑表单和类型管理页面。
const AppLayout = lazy(() => import('@/layouts/AppLayout.tsx'))
const ExpenseReportsPage = lazy(() => import('@/pages/ExpenseReportsPage.tsx'))
const ExpenseReportDetailPage = lazy(() => import('@/pages/ExpenseReportDetailPage.tsx'))
const ExpenseReportFormPage = lazy(() => import('@/pages/ExpenseReportFormPage.tsx'))
const ExpenseTypesPage = lazy(() => import('@/pages/ExpenseTypesPage.tsx'))

export default function App() {
  const { active, expired } = useStore(sessionStore)
  // Ant Design 组件默认是英文（例如空状态显示 No data），在最外层统一切成中文。
  // AntdApp 给页面提供 message 等提示的实例，组件里用 App.useApp() 取：静态方法读不到 ConfigProvider 的配置。
  // component={false}：不额外包一层 div，不影响现有布局
  return (
    <ConfigProvider locale={zhCN}>
      <AntdApp key={active?.id ?? (expired ? 'expired' : 'login')} component={false}>
        <Routes>
          <Route
            path="/login"
            element={
              active ? <Navigate to="/expense-reports" replace /> : <LoginPage expired={expired} />
            }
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
              element={
                <Result status="404" title="404" subTitle="页面不存在，请从左侧菜单进入。" />
              }
            />
          </Route>
        </Routes>
      </AntdApp>
    </ConfigProvider>
  )
}
