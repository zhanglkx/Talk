import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import {
  expenseReportsApi,
  type ExpenseReportDetail,
  type ExpenseReportListQuery,
  type UpdateExpenseReportInput,
} from '@/api/index.ts'
import { refetchAfterWrite } from '@/query-client.ts'

const reportKeys = {
  lists: ['expense-reports', 'list'] as const,
  detail: (id: string | undefined) => ['expense-reports', 'detail', id] as const,
}

export function useExpenseReports(query: ExpenseReportListQuery) {
  return useQuery({
    queryKey: [...reportKeys.lists, query],
    queryFn: ({ signal }) => expenseReportsApi.list(query, { signal }),
  })
}

export function useExpenseReport(id: string | undefined) {
  return useQuery({
    queryKey: reportKeys.detail(id),
    queryFn: id ? ({ signal }) => expenseReportsApi.detail(id, { signal }) : skipToken,
  })
}

// 详情缓存可能还没有刚保存的新增行。编辑时一旦漏掉这些行，整单保存会把它们删除。
// 本次挂载后的请求失败也会让 isFetchedAfterMount 变为 true，此时 data 仍可能是旧缓存。
export function editSnapshot(
  original: ExpenseReportDetail | undefined,
  query: UseQueryResult<ExpenseReportDetail>,
) {
  return original ?? (query.isFetchedAfterMount && query.isSuccess ? query.data : undefined)
}

export function useSaveExpenseReport(id?: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: UpdateExpenseReportInput) =>
      id ? expenseReportsApi.update(id, input) : expenseReportsApi.create(input),
    onSettled: (saved, error) => {
      // 即使响应丢失，服务端也可能已保存。重新读取受影响的列表和详情。
      const refetchType = refetchAfterWrite(error)
      void client.invalidateQueries({ queryKey: reportKeys.lists, refetchType })
      const detailId = saved?.id ?? id
      if (detailId)
        void client.invalidateQueries({ queryKey: reportKeys.detail(detailId), refetchType })
    },
  })
}
