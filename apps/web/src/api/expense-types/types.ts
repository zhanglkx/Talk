import type { components, operations } from '@/generated/openapi.ts'

export type ExpenseType = components['schemas']['ExpenseTypeModel']
export type CreateExpenseTypeInput =
  operations['ExpenseTypesController_create']['requestBody']['content']['application/json']
export type UpdateExpenseTypeInput =
  operations['ExpenseTypesController_update']['requestBody']['content']['application/json']
