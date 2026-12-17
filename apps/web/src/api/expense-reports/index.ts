import { httpClient, type RequestOptions } from '@/api/http/client.ts'
import type {
  CreateExpenseReportInput,
  ExpenseReportDetail,
  ExpenseReportListQuery,
  ExpenseReportPage,
  UpdateExpenseReportInput,
} from '@/api/expense-reports/types.ts'

const resource = '/expense-reports'

export const expenseReportsApi = {
  list: (query: ExpenseReportListQuery = {}, options?: Omit<RequestOptions, 'params'>) =>
    httpClient.get<ExpenseReportPage>(resource, { ...options, params: query }),

  detail: (id: string, options?: RequestOptions) =>
    httpClient.get<ExpenseReportDetail>(`${resource}/${encodeURIComponent(id)}`, options),

  create: (input: CreateExpenseReportInput, options?: RequestOptions) =>
    httpClient.post<ExpenseReportDetail>(resource, input, {
      ...options,
      retryOnGuardRejection: true,
    }),

  update: (id: string, input: UpdateExpenseReportInput, options?: RequestOptions) =>
    httpClient.post<ExpenseReportDetail>(`${resource}/${encodeURIComponent(id)}/update`, input, {
      ...options,
      retryOnGuardRejection: true,
    }),
}
