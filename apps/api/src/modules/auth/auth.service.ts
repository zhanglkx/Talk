import { createHash, randomUUIDv7 } from 'node:crypto'
import { Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JsonWebTokenError, JwtService } from '@nestjs/jwt'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'
import { verifyPassword } from '@/common/security/password-hash.js'
import type { validateEnvironment } from '@/config/environment.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { refreshClaimsSchema } from '@/modules/auth/dto/refresh.dto.js'

const DAY_SECONDS = 24 * 60 * 60
// 一次登录最多维持 30 天。首份刷新凭证有效 7 天，后续换发也不能延长会话。
const SESSION_SECONDS = 30 * DAY_SECONDS
const REFRESH_SECONDS = 7 * DAY_SECONDS

@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly datasource: DataSource,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService<ReturnType<typeof validateEnvironment>>,
  ) {}

  async login(uid: string, password: string) {
    // 两张表都通过本次事务的 manager 写入。签发或写入失败时，已写入的数据一起回滚。
    // 回调返回后 TypeORM 才会提交，提交成功后 Controller 才能拿到两份凭证。
    return this.datasource.transaction(async (manager) => {
      const user = await manager.getRepository(EmployeeEntity).findOne({
        where: { uid },
        select: {
          passwordHash: true,
          enabled: true,
          id: true,
        },
      })

      if (!user || !user.enabled) {
        throw new UnauthorizedException('账号或密码错误')
      }

      const isMatch = await verifyPassword(user.passwordHash, password)
      if (!isMatch) {
        throw new UnauthorizedException('账号或密码错误')
      }

      // sessionId 标识这次登录，两份凭证共用。refreshId 只标识这次签发的刷新凭证。
      const sessionId = randomUUIDv7()
      const refreshId = randomUUIDv7()
      // JWT 的签发时间 iat 以秒为单位，Date 用毫秒。以同一个 iat 起算，
      // 让刷新凭证的到期时间 exp、数据库的 expiresAt 和 Cookie 的 Expires 对齐。
      // Issued At（签发时间） 的缩写，
      const iat = Math.floor(Date.now() / 1000)
      const sessionExpiresAt = new Date((iat + SESSION_SECONDS) * 1000)
      const refreshTokenExpiresAt = new Date((iat + REFRESH_SECONDS) * 1000)

      // 刷新凭证通过外键引用会话，所以先写会话，再用同一个 sessionId 关联凭证。
      await manager.getRepository(AuthSessionEntity).insert({
        id: sessionId,
        employeeId: user.id,
        expiresAt: sessionExpiresAt,
      })

      // sub 标识员工，type 区分用途，jti 唯一标识每一份凭证。
      const base = { sub: user.id, sessionId, iat }
      // 访问凭证沿用 AuthModule 注册 JwtModule 时设置的密钥和有效期。
      const accessToken = await this.jwtService.signAsync(
        { ...base, type: 'access', jti: randomUUIDv7() },
        { algorithm: 'HS256' },
      )
      // 只为这次签发覆盖默认密钥和有效期。刷新凭证的 jti 同时作为数据库记录的主键。
      // 这里能取到 jwtConfig.refreshSecret 是因为 validateEnvironment 中配置了 jwtConfig: readJwtConfig(config),
      const refreshSecret = this.config.getOrThrow('jwtConfig.refreshSecret', { infer: true })
      const refreshToken = await this.jwtService.signAsync(
        { ...base, type: 'refresh', jti: refreshId },
        { algorithm: 'HS256', secret: refreshSecret, expiresIn: REFRESH_SECONDS },
      )

      // 刷新凭证只存哈希。续期时对 Cookie 中的完整 JWT 做同样的计算，就能查到这条记录。
      const tokenHash = createHash('sha256').update(refreshToken).digest('hex')
      // await 让写入错误传回事务回调，避免在写入结果确定前就返回成功。
      await manager.getRepository(RefreshTokenEntity).insert({
        id: refreshId,
        sessionId,
        tokenHash,
        expiresAt: refreshTokenExpiresAt,
      })

      return { accessToken, refreshToken, refreshTokenExpiresAt }
    })
  }

  async refreshToken(refreshToken: string) {
    const refreshSecret = this.config.getOrThrow('jwtConfig.refreshSecret', {
      infer: true,
    })

    let payload: unknown

    try {
      payload = await this.jwtService.verifyAsync(refreshToken, {
        secret: refreshSecret,
        algorithms: ['HS256'],
      })
    } catch (error) {
      if (error instanceof JsonWebTokenError || error instanceof SyntaxError) {
        throw new UnauthorizedException('请重新登录')
      }
      throw error
    }

    const claims = refreshClaimsSchema.safeParse(payload)

    if (!claims.success) {
      throw new UnauthorizedException('请重新登录')
    }

    const { sub, sessionId, jti } = claims.data

    const iat = Math.floor(Date.now() / 1000)

    const refreshTokenExpiresAt = new Date((iat + REFRESH_SECONDS) * 1000)

    const refreshId = randomUUIDv7()

    return this.datasource.transaction(async (manager) => {
      // 接下来写数据库校验和 Token 轮换

      const sessionData = await manager.getRepository(AuthSessionEntity).findOne({
        where: { id: sessionId },
        select: {
          id: true,
          expiresAt: true,
          revokedAt: true,
          employee: {
            id: true,
            enabled: true,
          },
        },
        relations: {
          employee: true,
        },
        lock: {
          mode: 'pessimistic_write',
          tables: ['auth_sessions'],
        },
      })

      if (!sessionData) {
        throw new UnauthorizedException('请重新登录')
      }

      const { expiresAt, revokedAt, employee } = sessionData

      if (
        revokedAt ||
        expiresAt.getTime() <= Date.now() ||
        sub !== sessionData.employee.id ||
        jti !== sessionData.id
      ) {
        throw new UnauthorizedException('请重新登录')
      }

      if (!employee.enabled) {
        throw new UnauthorizedException('账户已禁用')
      }

      // 签发新的 token
      // sub 标识员工，type 区分用途，jti 唯一标识每一份凭证。
      const base = { sub: employee.id, sessionId, iat }
      // 访问凭证沿用 AuthModule 注册 JwtModule 时设置的密钥和有效期。
      const accessToken = await this.jwtService.signAsync(
        { ...base, type: 'access', jti: randomUUIDv7() },
        { algorithm: 'HS256' },
      )

      const refreshToken = await this.jwtService.signAsync(
        { ...base, type: 'refresh', jti: refreshId },
        { algorithm: 'HS256', secret: refreshSecret, expiresIn: REFRESH_SECONDS },
      )

      return { accessToken, refreshToken, refreshTokenExpiresAt }
    })
  }
}
