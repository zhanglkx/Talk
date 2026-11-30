import { QueryFailedError } from 'typeorm'

// PostgreSQL 唯一约束冲突的错误码，见 https://www.postgresql.org/docs/18/errcodes-appendix.html
const UNIQUE_VIOLATION = '23505'

// 判断数据库错误是否撞上了指定名称的唯一约束。
// 只认约束名：同一张表以后可能有多个唯一约束，各自对应不同的业务错误
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false
  }
  const driverError: unknown = error.driverError
  return (
    typeof driverError === 'object' &&
    driverError !== null &&
    'code' in driverError &&
    driverError.code === UNIQUE_VIOLATION &&
    'constraint' in driverError &&
    driverError.constraint === constraint
  )
}
