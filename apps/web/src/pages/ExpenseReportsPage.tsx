import { Button, Flex, Input, Typography } from 'antd'
import type { FormEvent } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import ExpenseReportList from '@/features/expense-reports/ExpenseReportList.tsx'

export default function ExpenseReportsPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const keyword = params.get('keyword')?.trim() ?? ''
  const requestedPage = Number(params.get('page'))
  const pageSize = 10
  const page =
    Number.isSafeInteger(requestedPage) &&
    requestedPage >= 1 &&
    Number.isSafeInteger((requestedPage - 1) * pageSize)
      ? requestedPage
      : 1

  function showPage(nextPage: number, nextKeyword: string) {
    const nextParams = new URLSearchParams()
    if (nextKeyword) nextParams.set('keyword', nextKeyword)
    if (nextPage > 1) nextParams.set('page', String(nextPage))
    setParams(nextParams)
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('keyword')
    showPage(1, typeof value === 'string' ? value.trim() : '')
  }

  return (
    <Flex vertical gap="middle">
      <Flex justify="space-between" align="center" gap="small" wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          报销单
        </Typography.Title>
        <Button
          type="primary"
          onClick={() => void navigate({ pathname: 'new', search: location.search })}
        >
          新建草稿
        </Button>
      </Flex>
      <form key={keyword} role="search" onSubmit={search} onReset={() => showPage(1, '')}>
        <Flex gap="small" wrap>
          <Input
            name="keyword"
            aria-label="搜索事由"
            placeholder="搜索事由"
            defaultValue={keyword}
            style={{ width: 280, maxWidth: '100%' }}
          />
          <Button type="primary" htmlType="submit">
            搜索
          </Button>
          <Button htmlType="reset">清空</Button>
        </Flex>
      </form>
      <ExpenseReportList
        page={page}
        pageSize={pageSize}
        keyword={keyword}
        onPageChange={(nextPage) => showPage(nextPage, keyword)}
      />
    </Flex>
  )
}
