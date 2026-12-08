import { Button, Descriptions, Flex, Table, Tag, Typography } from 'antd'
import type { TableProps } from 'antd'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import type { ExpenseReportDetail } from '@/api/index.ts'
import { formatYuan } from '@/features/expense-reports/display.ts'
import ExpenseReportLoader from '@/features/expense-reports/ExpenseReportLoader.tsx'

type DraftItem = ExpenseReportDetail['items'][number]

const columns: TableProps<DraftItem>['columns'] = [
  {
    title: '报销类型',
    key: 'expenseType',
    render: (_, { expenseType }) => (
      <Flex gap="small" align="center">
        {expenseType.name}
        {!expenseType.enabled && <Tag>已停用</Tag>}
      </Flex>
    ),
  },
  {
    title: '金额',
    key: 'amount',
    align: 'right',
    render: (_, row) => `¥${formatYuan(row.amountCents)}`,
  },
  { title: '费用发生日期', dataIndex: 'incurredOn' },
  { title: '说明', key: 'description', render: (_, row) => row.description || '—' },
]

export default function ExpenseReportDetailPage() {
  const { id } = useParams()
  const { search } = useLocation()
  const navigate = useNavigate()
  return (
    <ExpenseReportLoader id={id}>
      {(report) => (
        <Flex vertical gap="middle">
          <Flex justify="space-between" align="center" gap="small" wrap>
            <Typography.Title level={3} style={{ margin: 0 }}>
              草稿详情
            </Typography.Title>
            <Flex align="center" gap="middle">
              <Link to={{ pathname: '/expense-reports', search }}>返回列表</Link>
              <Button type="primary" onClick={() => void navigate({ pathname: 'edit', search })}>
                编辑
              </Button>
            </Flex>
          </Flex>
          <Descriptions
            items={[
              { key: 'reason', label: '事由', children: report.reason },
              { key: 'status', label: '状态', children: <Tag>草稿</Tag> },
              { key: 'total', label: '总额', children: `¥${formatYuan(report.totalCents)}` },
            ]}
          />
          <Table<DraftItem>
            rowKey="id"
            columns={columns}
            dataSource={report.items}
            pagination={false}
            scroll={{ x: 540 }}
          />
        </Flex>
      )}
    </ExpenseReportLoader>
  )
}
