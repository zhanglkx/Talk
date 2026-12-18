import type { operations } from '@/generated/openapi.ts'

type Login = operations['AuthController_login']
export type LoginInput = Login['requestBody']['content']['application/json']
export type LoginResult = Login['responses'][200]['content']['application/json']['data']
export type RefreshResult =
  operations['AuthController_refreshToken']['responses'][200]['content']['application/json']['data']
export type LogoutResult =
  operations['AuthController_logout']['responses'][200]['content']['application/json']['data']

type ChangePassword = operations['AuthController_changePassword']
export type ChangePasswordInput = ChangePassword['requestBody']['content']['application/json']
export type ChangePasswordResult =
  ChangePassword['responses'][200]['content']['application/json']['data']
