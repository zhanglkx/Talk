import { useEffect, useState } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { Button, Flex, Layout, Menu, Typography, theme } from 'antd'
import { Link, Outlet, useMatch } from 'react-router'
import { getSession } from '@/auth/session.ts'
import { createReportFilters } from '@/features/expense-reports/list-filters.ts'
import ApiStatus from '@/layouts/ApiStatus.tsx'
import { createQueryClient } from '@/query-client.ts'

const { Header, Sider, Content } = Layout

const menuItems = [
  { key: '/expense-reports', label: <Link to="/expense-reports">报销单</Link> },
  { key: '/expense-types', label: <Link to="/expense-types">报销类型</Link> },
]

export default function AppLayout() {
  // 每次登录使用独立的缓存。旧保存操作即使晚结束，也只能刷新它原来的缓存。
  const [client] = useState(createQueryClient)
  const [reportFilters] = useState(createReportFilters)
  useEffect(() => () => client.clear(), [client])
  const { token } = theme.useToken()
  // 选中项跟随路由，直接访问、刷新和浏览器前进后退时也能保持一致
  const reportsMatch = useMatch('/expense-reports/*')
  const typesMatch = useMatch('/expense-types')
  const selectedKey = reportsMatch?.pathnameBase ?? typesMatch?.pathnameBase
  const divider = `1px solid ${token.colorBorderSecondary}`

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingInline: 'clamp(12px, 3vw, 24px)',
          background: token.colorBgContainer,
          borderBottom: divider,
        }}
      >
        <Typography.Title level={4} style={{ margin: 0 }}>
          星河报销
        </Typography.Title>
        <Flex align="center" gap="small">
          <ApiStatus />
          <Button type="text" onClick={() => getSession()?.end('logout')}>
            退出登录
          </Button>
        </Flex>
      </Header>
      <Layout>
        <Sider width={200} theme="light" style={{ borderInlineEnd: divider }}>
          <Menu
            mode="inline"
            selectedKeys={selectedKey ? [selectedKey] : []}
            items={menuItems}
            style={{ borderInlineEnd: 'none' }}
          />
        </Sider>
        <Content
          style={{
            margin: 24,
            minWidth: 0,
            padding: 24,
            background: token.colorBgContainer,
            borderRadius: token.borderRadiusLG,
          }}
        >
          <QueryClientProvider client={client}>
            <Outlet context={reportFilters} />
          </QueryClientProvider>
        </Content>
      </Layout>
    </Layout>
  )
}
