import { randomBytes } from 'node:crypto'
import { readDatabaseConnection, readJwtConfig, validateEnvironment } from '@/config/environment.js'

describe('JWT 启动配置', () => {
  const secret = randomBytes(32).toString('hex')
  const valid = { JWT_SECRET: secret, JWT_EXPIRES_IN: '900' }

  it.each([1, 900])('从传入的环境读取密钥，并保留 %i 秒的有效期', (seconds) => {
    const result = readJwtConfig({ ...valid, JWT_EXPIRES_IN: String(seconds) })
    // 只比较布尔值，避免失败时把密钥打印出来。
    expect(result.secret === secret).toBe(true)
    expect(result.expiresIn).toBe(seconds)
  })

  it.each([undefined, '', '   ', 123])('拒绝缺失、空白或非文本密钥（%#）', (value) => {
    expect(() => readJwtConfig({ ...valid, JWT_SECRET: value })).toThrow(/JWT_SECRET|密钥/)
  })

  it.each([undefined, '', '  ', '0', '-1', '1.5', '900s', 'Infinity'])(
    '有效期不是正整数秒时指出有效期错误（%#）',
    (value) => {
      expect(() => readJwtConfig({ ...valid, JWT_EXPIRES_IN: value })).toThrow(
        /JWT_EXPIRES_IN|有效期|时间间隔|过期时间/,
      )
    },
  )

  it('数据库配置可单独读取，API 启动时还须校验 JWT 配置', () => {
    // 仅调用配置函数，不建立数据库连接。
    const database = { DATABASE_URL: 'development-only' }
    expect(readDatabaseConnection(database)).toEqual({ url: database.DATABASE_URL })
    expect(() => validateEnvironment({ ...database, ...valid })).not.toThrow()
    expect(() => validateEnvironment({ ...database, JWT_EXPIRES_IN: '900' })).toThrow(
      /JWT_SECRET|密钥/,
    )
    expect(() => validateEnvironment({ ...database, ...valid, JWT_EXPIRES_IN: '0' })).toThrow()
  })
})
