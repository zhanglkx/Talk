import { readTestDatabaseConnection } from '@/config/test-database.js'

// 缺少 DATABASE_URL 时立刻报错。不能让它悄悄变成 undefined：pg 会改去连和系统用户同名的库，
// API 会在第一次查库时才失败，migration 甚至可能在错误的库里执行。
export function readDatabaseUrl(env: Record<string, unknown>): string {
  const url = env.DATABASE_URL
  if (typeof url !== 'string' || url.trim() === '') {
    throw new Error('缺少环境变量 DATABASE_URL')
  }
  return url
}

export function readDatabaseConnection(env: Record<string, unknown>) {
  if (env.NODE_ENV === 'test') return readTestDatabaseConnection(env)
  return { url: readDatabaseUrl(env) }
}

function readSigningSecret(
  env: Record<string, unknown>,
  name: 'JWT_SECRET' | 'JWT_REFRESH_SECRET',
) {
  const secret = env[name]
  if (typeof secret !== 'string' || secret.trim() === '') {
    throw new Error(`缺少环境变量 ${name}`)
  }
  // HS256 的密钥至少需要 256 位。只检查长度，保留实际签名用的原始值。
  if (Buffer.byteLength(secret) < 32) {
    throw new Error(`${name} 至少需要 32 字节`)
  }
  return secret
}

export function readJwtConfig(env: Record<string, unknown>) {
  const secret = readSigningSecret(env, 'JWT_SECRET')
  const refreshSecret = readSigningSecret(env, 'JWT_REFRESH_SECRET')
  // 两种凭证分开用密钥，刷新凭证就无法通过业务守卫的验签。
  if (refreshSecret === secret) {
    throw new Error('JWT_REFRESH_SECRET 必须和 JWT_SECRET 不同')
  }

  // JWT 库把没有单位的字符串当成毫秒，因此这里统一转换为数字秒。
  const raw = env.JWT_EXPIRES_IN
  const expiresIn = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw
  if (typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn <= 0) {
    throw new Error('JWT_EXPIRES_IN 必须是正整数秒')
  }

  // 业务守卫不会每次都查会话状态，因此将访问凭证的有效期限制在 15 分钟内。
  if (expiresIn > 15 * 60) {
    throw new Error('JWT_EXPIRES_IN 不能超过 900 秒')
  }

  return { secret, refreshSecret, expiresIn }
}

// 只有 API 启动需要 JWT 配置，迁移和种子脚本仍单独调用 readDatabaseConnection。
export function validateEnvironment(config: Record<string, unknown>) {
  return {
    ...config,
    databaseConnection: readDatabaseConnection(config),
    jwtConfig: readJwtConfig(config),
  }
}
