import { Flex, Typography } from 'antd'
import { useParams } from 'react-router'
import ExpenseReportForm from '@/features/expense-reports/ExpenseReportForm.tsx'
import ExpenseReportLoader from '@/features/expense-reports/ExpenseReportLoader.tsx'

export default function ExpenseReportFormPage() {
  const { id } = useParams()
  return (
    <Flex vertical gap="middle">
      <Typography.Title level={3} style={{ margin: 0 }}>
        {id ? '编辑草稿' : '新建草稿'}
      </Typography.Title>
      {id ? (
        <ExpenseReportLoader key={id} id={id} editing>
          {(report) => <ExpenseReportForm report={report} />}
        </ExpenseReportLoader>
      ) : (
        <ExpenseReportForm key="new" />
      )}
    </Flex>
  )
}
