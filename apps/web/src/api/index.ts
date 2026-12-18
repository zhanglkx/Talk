// 页面和业务 Hook 的公共入口；HTTP 实例与错误归一化实现留在 api 内部。
export { authApi } from '@/api/auth/index.ts'
export type {
  ChangePasswordInput,
  ChangePasswordResult,
  LoginInput,
  LoginResult,
} from '@/api/auth/types.ts'
export { healthApi } from '@/api/health/index.ts'
export type { HealthResponse } from '@/api/health/types.ts'
export { expenseTypesApi } from '@/api/expense-types/index.ts'
export type {
  ExpenseType,
  CreateExpenseTypeInput,
  UpdateExpenseTypeInput,
} from '@/api/expense-types/types.ts'
export { expenseReportsApi } from '@/api/expense-reports/index.ts'
export type {
  CreateExpenseReportInput,
  ExpenseReportDetail,
  ExpenseReportListQuery,
  ExpenseReportPage,
  ExpenseReportSummary,
  UpdateExpenseReportInput,
} from '@/api/expense-reports/types.ts'
export { ApiError, isRequestCanceled } from '@/api/http/errors.ts'
export type { ApiErrorKind, FieldError } from '@/api/http/errors.ts'
export type { RequestOptions } from '@/api/http/client.ts'
