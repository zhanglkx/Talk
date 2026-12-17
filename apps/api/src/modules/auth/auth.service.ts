import { createHash, randomUUIDv7 } from 'node:crypto'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JsonWebTokenError, JwtService } from '@nestjs/jwt'
import { InjectDataSource } from '@nestjs/typeorm'
import { IsNull, MoreThan, type DataSource, type EntityManager } from 'typeorm'
import { hashPassword, verifyPassword } from '@/common/security/password-hash.js'
import type { validateEnvironment } from '@/config/environment.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { refreshClaimsSchema } from '@/modules/auth/dto/refresh.dto.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

const DAY_SECONDS = 24 * 60 * 60
const SESSION_SECONDS = 30 * DAY_SECONDS
const REFRESH_SECONDS = 7 * DAY_SECONDS

/**
 * 计算刷新凭证的 SHA-256 哈希，供入库和查询时使用，避免在数据库中保存凭证明文。
 *
 * @param token 签发后或从 Cookie 中读取的完整刷新凭证。
 * @returns 由 64 个十六进制字符组成的哈希值。
 */
function hashRefreshToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

@Injectable()
export class AuthService {
  /**
   * Nest 创建认证服务时会注入以下依赖。
   *
   * @param datasource 用于开启事务，让会话和凭证的变更一起提交或回滚。
   * @param jwtService 用于签发和验证 JWT。
   * @param config 提供刷新凭证的签名密钥和访问凭证的有效期。
   */
  constructor(
    @InjectDataSource() private readonly datasource: DataSource,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService<ReturnType<typeof validateEnvironment>>,
  ) {}

  /**
   * 核对员工账号、启用状态和密码。验证通过后创建独立会话，签发访问凭证和刷新凭证。
   *
   * @param uid 已去除首尾空白的员工登录账号。
   * @param password 员工输入的原始密码，保留首尾空格。
   * @returns 事务提交后的访问凭证、刷新凭证和刷新凭证的到期时间。
   * @throws {UnauthorizedException} 账号不存在、已停用或密码错误时统一提示“账号或密码错误”。
   */
  async login(uid: string, password: string) {
    return this.datasource.transaction(async (manager) => {
      const user = await manager.getRepository(EmployeeEntity).findOne({
        where: { uid },
        select: { passwordHash: true, enabled: true, id: true, hasChangedInitialPassword: true },
        lock: { mode: 'pessimistic_read' },
      })

      if (!user || !user.enabled) {
        throw new UnauthorizedException('账号或密码错误')
      }

      const isMatch = await verifyPassword(user.passwordHash, password)
      if (!isMatch) {
        throw new UnauthorizedException('账号或密码错误')
      }

      return this.createSessionAndIssueTokens(manager, user.id, user.hasChangedInitialPassword)
    })
  }

  // 登录和首次改密都创建独立的 30 天会话。续期沿用原会话的截止时间。
  private async createSessionAndIssueTokens(
    manager: EntityManager,
    employeeId: string,
    hasChangedInitialPassword: boolean,
  ) {
    // iat（Issued At，签发时间）按秒计算，与两份凭证使用同一时间基准。
    const iat = Math.floor(Date.now() / 1000)
    const session = {
      id: randomUUIDv7(),
      employeeId,
      expiresAt: new Date((iat + SESSION_SECONDS) * 1000),
    }
    await manager.getRepository(AuthSessionEntity).insert(session)
    return this.issueTokens(manager, session, iat, hasChangedInitialPassword)
  }

  /**
   * 在原会话中换发两份凭证，保持会话截止时间不变。
   * 同一份刷新凭证只能成功使用一次。换发失败时，事务会回滚旧凭证的使用标记。
   *
   * @param oldRefreshToken 浏览器通过 refresh_token Cookie 提交的旧刷新凭证。
   * @returns 新的访问凭证、刷新凭证和用于设置 Cookie 的到期时间。
   * @throws {UnauthorizedException} 凭证无效或已用、会话失效、员工身份不符或账号停用时抛出。
   */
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
          employee: { id: true, enabled: true, hasChangedInitialPassword: true },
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
      return this.issueTokens(manager, session, iat, session.employee.hasChangedInitialPassword)
    })
  }

  /**
   * 校验刷新凭证的签名、有效期、用途和必填字段。
   * 校验通过后，refreshToken 还需在事务中确认会话仍有效、凭证未被使用。
   *
   * @param token 从 refresh_token Cookie 读取的完整 JWT。
   * @returns 校验后的凭证信息，包括员工 ID（sub）、会话 ID（sessionId）、
   * 刷新凭证 ID（jti）、用途（type）和到期时间（exp，单位为秒）。
   * @throws {UnauthorizedException} 凭证无效、已过期或用途不符时抛出。
   */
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

  /**
   * 登录、首次改密和续期共用的签发逻辑。两份凭证最晚在会话到期时失效。
   * 将新刷新凭证的哈希写入数据库后，调用方才能提交本次事务。
   *
   * @param manager 调用方当前事务的实体管理器，用于保存新凭证记录。
   * @param session 本次登录的会话，包含会话 ID、员工 ID 和会话截止时间。
   * @param iat 两份 JWT 共用的签发时间（Unix 时间戳，单位为秒）。
   * @returns 访问凭证、刷新凭证和与数据库记录一致的刷新凭证到期时间。
   * @throws {UnauthorizedException} 会话剩余有效期不足一整秒时抛出。
   */
  private async issueTokens(
    manager: EntityManager,
    session: Pick<AuthSessionEntity, 'id' | 'employeeId' | 'expiresAt'>,
    iat: number,
    hasChangedInitialPassword: boolean,
  ) {
    // JWT 用整秒表示时间。两份凭证最多只能用到会话到期，Cookie 和数据库与刷新凭证同步。
    // 计算新 Refresh Token 的过期时间，确保它不会超过本次登录的最长有效期
    const remaining = Math.floor(session.expiresAt.getTime() / 1000) - iat
    if (remaining <= 0) throw new UnauthorizedException('请重新登录')
    const { expiresIn, refreshSecret } = this.config.getOrThrow('jwtConfig', { infer: true })
    const refreshSeconds = Math.min(REFRESH_SECONDS, remaining)
    // 计算具体的过期日期
    const refreshTokenExpiresAt = new Date((iat + refreshSeconds) * 1000)

    const base = { sub: session.employeeId, sessionId: session.id, iat }
    // 在 [auth.module.ts 第 15 行](./auth.module.ts#L15) 已经配置了默认密钥。
    //可以简单理解为 JwtService 内部会这样选择密钥。  const secret = 本次传入的密钥 || 模块配置的默认密钥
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

    return {
      accessToken,
      refreshToken,
      refreshTokenExpiresAt,
      hasChangedInitialPassword,
    }
  }

  /**
   * 只撤销这一次登录。即使刷新抢先换了新凭证，旧凭证仍能找到同一条会话。
   * @param refreshToken 浏览器通过 refresh_token Cookie 提交的完整凭证。
   */
  async logout(refreshToken: string): Promise<void> {
    const tokenHash = hashRefreshToken(refreshToken)

    await this.datasource.transaction(async (manager) => {
      // 退出只用哈希定位会话，不要求凭证仍能续期。找不到记录时不能撤销其他会话。
      const token = await manager.getRepository(RefreshTokenEntity).findOne({
        where: { tokenHash },
        select: { sessionId: true },
      })
      if (!token) return

      // 与刷新锁住同一行，等拿到锁再判断是否需要撤销。
      const sessions = manager.getRepository(AuthSessionEntity)
      const session = await sessions.findOne({
        where: { id: token.sessionId },
        select: { id: true, expiresAt: true, revokedAt: true },
        lock: { mode: 'pessimistic_write' },
      })
      const now = new Date()
      if (!session || session.revokedAt || session.expiresAt <= now) return

      await sessions.update({ id: session.id }, { revokedAt: now })
    })
  }

  /** 首次改密成功后，全部旧会话失效，发起改密的设备获得新会话。 */
  async changePassword(
    sessionId: string,
    employeeId: string,
    oldPassword: string,
    newPassword: string,
  ) {
    return this.datasource.transaction(async (manager) => {
      const employees = manager.getRepository(EmployeeEntity)
      const sessions = manager.getRepository(AuthSessionEntity)

      // 先锁员工，让多设备改密和使用旧密码的登录按顺序执行。
      const employee = await employees.findOne({
        where: { id: employeeId },
        select: { enabled: true, passwordHash: true, hasChangedInitialPassword: true },
        lock: { mode: 'pessimistic_write' },
      })
      if (!employee?.enabled) throw new UnauthorizedException('请重新登录')

      // 只锁本人发起请求的会话。等锁期间可能已退出或在另一台设备完成改密。
      const session = await sessions.findOne({
        where: { id: sessionId, employeeId },
        select: { expiresAt: true, revokedAt: true },
        lock: { mode: 'pessimistic_write' },
      })
      if (!session || session.revokedAt || session.expiresAt <= new Date()) {
        throw new UnauthorizedException('请重新登录')
      }

      if (employee.hasChangedInitialPassword) {
        throw new ConflictException('已经完成首次改密')
      }

      if (!(await verifyPassword(employee.passwordHash, oldPassword))) {
        throw new BadRequestException({
          message: '原密码错误',
          fieldErrors: [{ path: ['oldPassword'], message: '原密码错误' }],
        })
      }

      await employees.update(employeeId, {
        passwordHash: await hashPassword(newPassword),
        hasChangedInitialPassword: true,
      })

      // 先撤销再新建，避免把新会话一起撤销。签发或写入失败时整个事务回滚。
      await sessions.update({ employeeId, revokedAt: IsNull() }, { revokedAt: new Date() })
      return this.createSessionAndIssueTokens(manager, employeeId, true)
    })
  }
}
