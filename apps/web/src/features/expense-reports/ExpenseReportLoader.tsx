import type { ReactNode } from 'react'
import { Alert, Button, Flex, Result, Spin } from 'antd'
import { Link, useLocation } from 'react-router'
import { ApiError, type ExpenseReportDetail } from '@/api/index.ts'
import { useExpenseReport } from '@/features/expense-reports/hooks.ts'

interface ExpenseReportLoaderProps {
  id: string | undefined
  children: (report: ExpenseReportDetail) => ReactNode
}

export default function ExpenseReportLoader({ id, children }: ExpenseReportLoaderProps) {
  const query = useExpenseReport(id)
  const { search } = useLocation()
  const backLink = <Link to={`/expense-reports${search}`}>返回列表</Link>

  if (query.error instanceof ApiError && query.error.status === 404) {
    return <Result status="404" title="草稿不可用" subTitle="找不到这张报销单。" extra={backLink} />
  }

  return (
    <Flex vertical gap="middle">
      {query.isError && (
        <Alert
          type="error"
          showIcon
          title="草稿加载失败"
          description={query.error.message}
          action={
            <Flex align="center" gap="small">
              <Button size="small" loading={query.isFetching} onClick={() => void query.refetch()}>
                重试
              </Button>
              {backLink}
            </Flex>
          }
        />
      )}
      {query.isPending && <Spin aria-label="正在加载草稿" />}
      {query.data && children(query.data)}
    </Flex>
  )
}
