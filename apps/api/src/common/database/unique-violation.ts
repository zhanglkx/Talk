import { QueryFailedError } from 'typeorm'
import { getSqlState } from '@/common/database/sql-state.js'

// PostgreSQL 唯一约束冲突的错误码，见 https://www.postgresql.org/docs/18/errcodes-appendix.html
const UNIQUE_VIOLATION = '23505'

// 同一张表可能有多个唯一约束，只有指定列对应的约束冲突才能翻译成业务提示。
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  return (
    error instanceof QueryFailedError &&
    getSqlState(error) === UNIQUE_VIOLATION &&
    'constraint' in error.driverError &&
    error.driverError.constraint === constraint
  )
}
