import { skipToken, useQuery } from '@tanstack/react-query'
import { expenseReportsApi, type ExpenseReportListQuery } from '@/api/index.ts'

export const reportKeys = {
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
