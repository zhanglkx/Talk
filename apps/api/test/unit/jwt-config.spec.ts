import { randomBytes } from 'node:crypto'
import { readDatabaseConnection, readJwtConfig, validateEnvironment } from '@/config/environment.js'

describe('JWT 启动配置', () => {
  const secret = randomBytes(32).toString('hex')
  const refreshSecret = randomBytes(32).toString('hex')
  const valid = { JWT_SECRET: secret, JWT_REFRESH_SECRET: refreshSecret, JWT_EXPIRES_IN: '900' }

  it.each([1, 900])('从传入的环境读取密钥，并保留 %i 秒的有效期', (seconds) => {
    const result = readJwtConfig({ ...valid, JWT_EXPIRES_IN: String(seconds) })
    // 只比较布尔值，避免失败时把密钥打印出来。
    expect(result.secret === secret).toBe(true)
    expect(result.refreshSecret === refreshSecret).toBe(true)
    expect(result.expiresIn).toBe(seconds)
  })

  it.each([undefined, '', ' '.repeat(32), 123, 'a'.repeat(31), secret])(
    '拒绝无效或与访问密钥相同的刷新密钥（%#）',
    (value) => {
      expect(() => readJwtConfig({ ...valid, JWT_REFRESH_SECRET: value })).toThrow(
        /JWT_REFRESH_SECRET/,
      )
    },
  )

  it.each([undefined, '', ' '.repeat(32), 123])('拒绝缺失、空白或非文本密钥（%#）', (value) => {
    expect(() => readJwtConfig({ ...valid, JWT_SECRET: value })).toThrow(/JWT_SECRET|密钥/)
  })

  it('密钥至少 32 字节，长度不足时不在错误中暴露原始值', () => {
    const boundary = secret.slice(0, 32)
    const short = boundary.slice(1)
    expect(readJwtConfig({ ...valid, JWT_SECRET: boundary }).secret === boundary).toBe(true)
    expect(() => readJwtConfig({ ...valid, JWT_SECRET: short })).toThrow(
      /^JWT_SECRET 至少需要 32 字节$/,
    )
  })

  it.each([
    undefined,
    '',
    '  ',
    '0',
    '-1',
    '1.5',
    '900s',
    '901',
    'Infinity',
    '1e3',
    '0x10',
    '9007199254740992',
    true,
    0,
    -1,
    1.5,
  ])('拒绝非法的有效期 %j', (value) => {
    expect(() => readJwtConfig({ ...valid, JWT_EXPIRES_IN: value })).toThrow(/JWT_EXPIRES_IN/)
  })

  it('API 启动时提供已校验的密钥和数字秒数', () => {
    const config = validateEnvironment({ DATABASE_URL: 'development-only', ...valid })
    expect(config.jwtConfig.secret === secret).toBe(true)
    expect(config.jwtConfig.expiresIn).toBe(900)
  })

  it('数据库配置可单独读取，API 启动时还须校验 JWT 配置', () => {
    // 仅调用配置函数，不建立数据库连接。
    const database = { DATABASE_URL: 'development-only' }
    expect(readDatabaseConnection(database)).toEqual({ url: database.DATABASE_URL })
    expect(() => validateEnvironment({ ...database, JWT_EXPIRES_IN: '900' })).toThrow(
      /JWT_SECRET|密钥/,
    )
    expect(() => validateEnvironment({ ...database, ...valid, JWT_EXPIRES_IN: '0' })).toThrow(
      /JWT_EXPIRES_IN/,
    )
  })
})
