import type { operations } from '@/generated/openapi.ts'

export type LoginInput =
  operations['AuthController_login']['requestBody']['content']['application/json']
