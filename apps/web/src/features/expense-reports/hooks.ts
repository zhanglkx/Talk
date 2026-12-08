import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  expenseReportsApi,
  type ExpenseReportListQuery,
  type UpdateExpenseReportInput,
} from '@/api/index.ts'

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

export function useSaveExpenseReport(id?: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: UpdateExpenseReportInput) =>
      id ? expenseReportsApi.update(id, input) : expenseReportsApi.create(input),
    onSettled: (saved) => {
      // 即使响应丢失，服务端也可能已保存。重新读取受影响的列表和详情。
      void client.invalidateQueries({ queryKey: reportKeys.lists })
      const detailId = saved?.id ?? id
      if (detailId) void client.invalidateQueries({ queryKey: reportKeys.detail(detailId) })
    },
  })
}
