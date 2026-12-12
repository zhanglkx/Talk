import { QueryFailedError } from 'typeorm'
import { getSqlState } from '@/common/database/sql-state.js'

describe('数据库异常的日志字段', () => {
  it('只接受驱动返回的五位 SQLSTATE，不透传其他错误内容', () => {
    function queryFailure(code: unknown) {
      return new QueryFailedError('SELECT $1', ['测试参数'], Object.assign(new Error(), { code }))
    }
    expect(getSqlState(queryFailure('22P02'))).toBe('22P02')
    for (const code of [undefined, 23505, '42', 'XX000: 额外信息', 'abcde']) {
      expect(getSqlState(queryFailure(code))).toBeUndefined()
    }
    expect(getSqlState({ code: '23505' })).toBeUndefined()
  })
})
