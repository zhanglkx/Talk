import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { ExpenseReportDetail } from '@/api/index.ts'
import { editSnapshot } from '@/features/expense-reports/hooks.ts'
import { initialDraftValues } from '@/features/expense-reports/form-values.ts'

const item = {
  id: 'first',
  expenseType: { id: 'type', name: '交通', enabled: true },
  amountCents: 100,
  incurredOn: '2026-12-08',
  description: '',
}
const cached: ExpenseReportDetail = {
  id: 'report',
  reason: '拜访',
  status: 'draft',
  totalCents: 100,
  createdAt: '2026-12-08T00:00:00Z',
  updatedAt: '2026-12-08T00:00:00Z',
  items: [item],
}
const saved = { ...cached, totalCents: 200, items: [item, { ...item, id: 'added' }] }

function openEditor() {
  const client = new QueryClient()
  const queryKey = ['detail', cached.id]
  client.setQueryData(queryKey, cached)
  const queryFn = vi.fn<() => Promise<ExpenseReportDetail>>()
  const observer = new QueryObserver(client, { queryKey, queryFn, retry: false })
  return { observer, queryFn }
}

describe('编辑草稿的初始值', () => {
  it('重新进入编辑页先等详情回读，回读失败也不把旧缓存填入表单，重试成功后保留新增行', async () => {
    const { observer, queryFn } = openEditor()
    queryFn.mockRejectedValueOnce(new Error('请求失败')).mockResolvedValueOnce(saved)
    const unsubscribe = observer.subscribe(() => {})
    try {
      const pending = observer.getCurrentResult()
      expect(pending).toMatchObject({ data: cached, isSuccess: true, isFetching: true })
      expect(editSnapshot(undefined, pending)).toBeUndefined()

      const failed = await observer.refetch({ cancelRefetch: false })
      expect(failed).toMatchObject({ data: cached, isError: true, isFetchedAfterMount: true })
      expect(editSnapshot(undefined, failed)).toBeUndefined()

      const snapshot = editSnapshot(undefined, await observer.refetch())
      expect(initialDraftValues(snapshot).items.map((row) => row.id)).toEqual(['first', 'added'])
    } finally {
      unsubscribe()
    }
  })

  it('开始编辑后，后台刷新成功或失败都沿用打开时的明细', async () => {
    const { observer, queryFn } = openEditor()
    queryFn
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce(cached)
      .mockRejectedValueOnce(new Error('请求失败'))
    const original = editSnapshot(undefined, await observer.refetch())
    expect(original).toEqual(saved)
    expect(editSnapshot(original, await observer.refetch())).toBe(original)
    expect(editSnapshot(original, await observer.refetch())).toBe(original)
  })
})
