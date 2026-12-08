import type { components, operations } from '@/generated/openapi.ts'

export type ExpenseReportDetail = components['schemas']['ExpenseReportDetailModel']
export type ExpenseReportPage = components['schemas']['ExpenseReportPageModel']
export type ExpenseReportSummary = ExpenseReportPage['items'][number]
export type ExpenseReportListQuery = NonNullable<
  operations['ExpenseReportsController_findAll']['parameters']['query']
>
export type CreateExpenseReportInput =
  operations['ExpenseReportsController_create']['requestBody']['content']['application/json']
export type UpdateExpenseReportInput =
  operations['ExpenseReportsController_update']['requestBody']['content']['application/json']
