import { QueryFailedError } from 'typeorm'

// PostgreSQL 的 SQLSTATE 固定为五位大写字母或数字。只提取错误码，
// 不把可能含 SQL、绑定参数和用户输入的原始异常交给日志系统。
export function getSqlState(error: unknown): string | undefined {
  if (!(error instanceof QueryFailedError)) return undefined
  const driver: unknown = error.driverError
  if (typeof driver !== 'object' || driver === null) return undefined
  if (!('code' in driver) || typeof driver.code !== 'string') return undefined
  return /^[A-Z0-9]{5}$/.test(driver.code) ? driver.code : undefined
}
