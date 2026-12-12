import { useState, type ReactNode } from 'react'
import { Alert, Button, Flex, Result, Spin } from 'antd'
import { Link, useLocation } from 'react-router'
import { ApiError, type ExpenseReportDetail } from '@/api/index.ts'
import { editSnapshot, useExpenseReport } from '@/features/expense-reports/hooks.ts'

interface ExpenseReportLoaderProps {
  id: string | undefined
  editing?: boolean
  children: (report: ExpenseReportDetail) => ReactNode
}

export default function ExpenseReportLoader({ id, editing, children }: ExpenseReportLoaderProps) {
  const query = useExpenseReport(id)
  const [original, setOriginal] = useState<ExpenseReportDetail>()
  // 详情页可以先展示缓存。编辑页只取一次成功回读的快照，后台刷新不替换原行 ID 或未保存的输入。
  const report = editing ? editSnapshot(original, query) : query.data
  if (editing && report && !original) setOriginal(report)
  const { search } = useLocation()
  const backLink = <Link to={`/expense-reports${search}`}>返回列表</Link>

  if (!original && query.error instanceof ApiError && query.error.status === 404) {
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
      {!report && !query.isError && <Spin aria-label="正在加载草稿" />}
      {report && children(report)}
    </Flex>
  )
}
