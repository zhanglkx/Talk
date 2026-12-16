import type { operations } from '@/generated/openapi.ts'

type Login = operations['AuthController_login']
export type LoginInput = Login['requestBody']['content']['application/json']
export type AccessToken = Login['responses'][200]['content']['application/json']['data']
