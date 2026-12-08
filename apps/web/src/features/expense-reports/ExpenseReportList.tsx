import { Alert, Button, Empty, Flex, Pagination, Table, Tag } from 'antd'
import type { TableProps } from 'antd'
import { Link, useLocation } from 'react-router'
import type { ExpenseReportSummary } from '@/api/index.ts'
import { formatReportTime, formatYuan } from '@/features/expense-reports/display.ts'
import { useExpenseReports } from '@/features/expense-reports/hooks.ts'

interface Props {
  page: number
  pageSize: number
  keyword: string
  onPageChange: (page: number) => void
}

export default function ExpenseReportList({ page, pageSize, keyword, onPageChange }: Props) {
  const { search } = useLocation()
  const { data, error, isFetching, refetch } = useExpenseReports({
    page,
    pageSize,
    ...(keyword ? { keyword } : {}),
  })
  const columns: TableProps<ExpenseReportSummary>['columns'] = [
    { title: '事由', dataIndex: 'reason' },
    {
      title: '总额',
      key: 'total',
      align: 'right',
      render: (_, row) => `¥${formatYuan(row.totalCents)}`,
    },
    { title: '状态', key: 'status', render: () => <Tag>草稿</Tag> },
    { title: '创建时间', key: 'createdAt', render: (_, row) => formatReportTime(row.createdAt) },
    {
      title: '操作',
      key: 'actions',
      render: (_, row) => <Link to={{ pathname: row.id, search }}>查看</Link>,
    },
  ]
  const emptyText = keyword ? '没有符合条件的草稿' : '暂无报销草稿'

  return (
    <Flex vertical gap="middle">
      {error && (
        <Alert
          showIcon
          type="error"
          title="草稿列表加载失败"
          description={error.message}
          action={
            <Button size="small" loading={isFetching} onClick={() => void refetch()}>
              重试
            </Button>
          }
        />
      )}
      {(data || !error) && (
        <Table<ExpenseReportSummary>
          rowKey="id"
          columns={columns}
          dataSource={data?.items}
          loading={isFetching}
          pagination={false}
          scroll={{ x: 620 }}
          locale={{
            emptyText: data ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={data.total > 0 ? '本页暂无草稿' : emptyText}
              />
            ) : (
              '正在加载草稿…'
            ),
          }}
        />
      )}
      {data && data.total > 0 && (
        <Flex justify="end" align="center" gap="small" wrap>
          {data.items.length === 0 && <Button onClick={() => onPageChange(1)}>返回第一页</Button>}
          <Pagination
            current={data.page}
            pageSize={data.pageSize}
            total={data.total}
            showSizeChanger={false}
            onChange={onPageChange}
            showTotal={(total) => `共 ${total} 条`}
          />
        </Flex>
      )}
    </Flex>
  )
}
