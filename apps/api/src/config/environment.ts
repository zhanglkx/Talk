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

export function readJwtConfig(env: Record<string, unknown>) {
  const secret = env.JWT_SECRET
  if (typeof secret !== 'string' || secret.trim() === '') {
    throw new Error('缺少环境变量 JWT_SECRET')
  }
  // HS256 的密钥至少需要 256 位。只检查长度，保留实际签名用的原始值。
  if (Buffer.byteLength(secret) < 32) {
    throw new Error('JWT_SECRET 至少需要 32 字节')
  }

  // JWT 库把没有单位的字符串当成毫秒，因此这里统一转换为数字秒。
  const raw = env.JWT_EXPIRES_IN
  const expiresIn = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw
  if (typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn <= 0) {
    throw new Error('JWT_EXPIRES_IN 必须是正整数秒')
  }

  return { secret, expiresIn }
}

// 只有 API 启动需要 JWT 配置，迁移和种子脚本仍单独调用 readDatabaseConnection。
export function validateEnvironment(config: Record<string, unknown>) {
  return {
    ...config,
    databaseConnection: readDatabaseConnection(config),
    jwtConfig: readJwtConfig(config),
  }
}
