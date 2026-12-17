import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import { JsonWebTokenError, JwtService } from '@nestjs/jwt'
import { z } from 'zod'
import { Reflector } from '@nestjs/core'
import { IS_PUBLIC_KEY } from '@/modules/auth/public.decorator.js'
import type { AuthRequest } from '@/common/request-context.js'
import { DataSource } from 'typeorm'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { IS_SKIP_PASSWORD_CHECK } from '@/modules/auth/SkipPasswordCheck.decorator.js'

// 验签后还要检查用途和必填字段。只允许访问凭证进入业务接口，缺少会话标识的旧凭证也会被拒绝。
const claimsSchema = z.object({
  sub: z.uuid(),
  type: z.literal('access'),
  sessionId: z.uuid(),
  jti: z.uuid(),
  exp: z.int().positive(),
})

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
    private dataSource: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    const isSkipPasswordCheck = this.reflector.getAllAndOverride<boolean>(IS_SKIP_PASSWORD_CHECK, [
      context.getHandler(),
      context.getClass(),
    ])

    if (isPublic) return true

    const request = context.switchToHttp().getRequest<AuthRequest>()
    const token = request.headers.authorization?.match(/^Bearer +([^\s,]+)$/i)?.[1]
    // 同名请求头可能被合并或只保留第一条，拒绝身份不明确的请求。
    // 判断同一个 HTTP 请求中，是否传了多个 Authorization 请求头。
    if (!token || (request.headersDistinct?.authorization?.length ?? 0) > 1) {
      throw new UnauthorizedException('请重新登录')
    }

    let payload: unknown
    try {
      // 沿用 JwtModule 的访问凭证密钥，并将验签算法限定为签发时使用的 HS256。
      payload = await this.jwtService.verifyAsync(token, { algorithms: ['HS256'] })
    } catch (error) {
      // 凭证解析或验签失败时不暴露细节，其他服务异常交给全局过滤器。
      if (error instanceof JsonWebTokenError || error instanceof SyntaxError) {
        throw new UnauthorizedException('请重新登录')
      }
      throw error
    }

    const claims = claimsSchema.safeParse(payload)

    if (!claims.success) throw new UnauthorizedException('请重新登录')

    const { sub, sessionId } = claims.data

    const employeeData = await this.dataSource.getRepository(EmployeeEntity).findOne({
      where: { id: sub },
      select: { hasChangedInitialPassword: true, enabled: true },
    })

    const sessionData = await this.dataSource.getRepository(AuthSessionEntity).findOne({
      where: { id: sessionId },
      select: { expiresAt: true, revokedAt: true, employeeId: true, id: true },
    })

    if (
      !employeeData ||
      !employeeData.enabled ||
      !sessionData ||
      sessionData.expiresAt <= new Date() ||
      sessionData.employeeId !== sub ||
      sessionData.revokedAt
    ) {
      throw new UnauthorizedException('请重新登录')
    }

    if (!employeeData.hasChangedInitialPassword && !isSkipPasswordCheck) {
      throw new ForbiddenException({
        code: 40301,
        message: '请先修改初始密码',
      })
    }

    request.employeeId = claims.data.sub
    request.sessionId = sessionData.id
    return true
  }
}
