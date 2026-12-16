import { createHash, randomUUIDv7 } from 'node:crypto'
import { Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JsonWebTokenError, JwtService } from '@nestjs/jwt'
import { InjectDataSource } from '@nestjs/typeorm'
import { IsNull, MoreThan, type DataSource, type EntityManager } from 'typeorm'
import { verifyPassword } from '@/common/security/password-hash.js'
import type { validateEnvironment } from '@/config/environment.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { refreshClaimsSchema } from '@/modules/auth/dto/refresh.dto.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

const DAY_SECONDS = 24 * 60 * 60
const SESSION_SECONDS = 30 * DAY_SECONDS
const REFRESH_SECONDS = 7 * DAY_SECONDS

function hashRefreshToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly datasource: DataSource,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService<ReturnType<typeof validateEnvironment>>,
  ) {}

  async login(uid: string, password: string) {
    return this.datasource.transaction(async (manager) => {
      const user = await manager.getRepository(EmployeeEntity).findOne({
        where: { uid },
        select: { passwordHash: true, enabled: true, id: true },
      })

      if (!user || !user.enabled) {
        throw new UnauthorizedException('账号或密码错误')
      }

      const isMatch = await verifyPassword(user.passwordHash, password)
      if (!isMatch) {
        throw new UnauthorizedException('账号或密码错误')
      }

      // 只有登录才新建会话。后续每次轮换都沿用这个 ID 和 30 天的截止时间。
      const iat = Math.floor(Date.now() / 1000)
      const session = {
        id: randomUUIDv7(),
        employeeId: user.id,
        expiresAt: new Date((iat + SESSION_SECONDS) * 1000),
      }
      await manager.getRepository(AuthSessionEntity).insert(session)
      return this.issueTokens(manager, session, iat)
    })
  }

  async refreshToken(oldRefreshToken: string) {
    const { sub, sessionId, jti, exp } = await this.verifyRefreshToken(oldRefreshToken)
    const tokenHash = hashRefreshToken(oldRefreshToken)

    return this.datasource.transaction(async (manager) => {
      const tokens = manager.getRepository(RefreshTokenEntity)
      // jti 标识旧凭证，sessionId 标识那次登录。先用完整凭证的哈希找到它对应的会话。
      const oldToken = await tokens.findOne({
        where: { tokenHash },
        select: { id: true, sessionId: true },
      })
      if (!oldToken || oldToken.id !== jti || oldToken.sessionId !== sessionId) {
        throw new UnauthorizedException('请重新登录')
      }

      // 同一次登录的刷新和退出都锁这条会话，其他设备上的会话不受影响。
      const session = await manager.getRepository(AuthSessionEntity).findOne({
        where: { id: oldToken.sessionId },
        select: {
          id: true,
          employeeId: true,
          expiresAt: true,
          revokedAt: true,
          employee: { id: true, enabled: true },
        },
        relations: { employee: true },
        lock: { mode: 'pessimistic_write', tables: ['auth_sessions'] },
      })

      // 等锁期间可能已经过期或被撤销，拿到锁后再取当前时间。
      const now = new Date()
      const iat = Math.floor(now.getTime() / 1000)
      if (
        !session ||
        session.revokedAt ||
        session.expiresAt <= now ||
        session.employeeId !== sub ||
        !session.employee.enabled ||
        exp <= iat
      ) {
        throw new UnauthorizedException('请重新登录')
      }

      // 用一次条件更新重新核对旧记录并标记已用。第二个请求等到锁后，已经没有符合条件的记录。
      const result = await tokens.update(
        { id: jti, sessionId, tokenHash, usedAt: IsNull(), expiresAt: MoreThan(now) },
        { usedAt: now },
      )
      if (result.affected !== 1) throw new UnauthorizedException('请重新登录')

      // 新凭证签发或写入失败时，旧凭证的 usedAt 也随事务回滚。
      return this.issueTokens(manager, session, iat)
    })
  }

  private async verifyRefreshToken(token: string) {
    // validateEnvironment 通过 readJwtConfig 注册了 jwtConfig，刷新凭证使用独立的签名密钥。
    const secret = this.config.getOrThrow('jwtConfig.refreshSecret', { infer: true })
    let payload: unknown
    try {
      payload = await this.jwtService.verifyAsync(token, { secret, algorithms: ['HS256'] })
    } catch (error) {
      if (error instanceof JsonWebTokenError || error instanceof SyntaxError) {
        throw new UnauthorizedException('请重新登录')
      }
      throw error
    }

    const claims = refreshClaimsSchema.safeParse(payload)
    if (!claims.success) throw new UnauthorizedException('请重新登录')
    return claims.data
  }

  private async issueTokens(
    manager: EntityManager,
    session: Pick<AuthSessionEntity, 'id' | 'employeeId' | 'expiresAt'>,
    iat: number,
  ) {
    // JWT 用整秒表示时间。两份凭证最多只能用到会话到期，Cookie 和数据库与刷新凭证同步。
    const remaining = Math.floor(session.expiresAt.getTime() / 1000) - iat
    if (remaining <= 0) throw new UnauthorizedException('请重新登录')
    const { expiresIn, refreshSecret } = this.config.getOrThrow('jwtConfig', { infer: true })
    const refreshSeconds = Math.min(REFRESH_SECONDS, remaining)
    const refreshTokenExpiresAt = new Date((iat + refreshSeconds) * 1000)

    const base = { sub: session.employeeId, sessionId: session.id, iat }
    const accessToken = await this.jwtService.signAsync(
      { ...base, type: 'access', jti: randomUUIDv7() },
      { algorithm: 'HS256', expiresIn: Math.min(expiresIn, remaining) },
    )
    // 只为刷新凭证覆盖默认签名密钥。新 jti 同时是 refresh_tokens 的主键。
    const refreshId = randomUUIDv7()
    const refreshToken = await this.jwtService.signAsync(
      { ...base, type: 'refresh', jti: refreshId },
      { algorithm: 'HS256', secret: refreshSecret, expiresIn: refreshSeconds },
    )
    await manager.getRepository(RefreshTokenEntity).insert({
      id: refreshId,
      sessionId: session.id,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshTokenExpiresAt,
    })

    return { accessToken, refreshToken, refreshTokenExpiresAt }
  }
}
