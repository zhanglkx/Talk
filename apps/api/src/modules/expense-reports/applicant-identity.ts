import {
  createParamDecorator,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
  type ValueProvider,
} from '@nestjs/common'
import type { Request } from 'express'

type ApplicantIdResolver = () => string | undefined
type ApplicantRequest = Request & { applicantId?: string }

// Nest 用这个标识查找身份解析函数。测试可替换函数模拟两位申请人，无需开放客户端指定身份的入口。
export const APPLICANT_ID_RESOLVER = Symbol('APPLICANT_ID_RESOLVER')

// 登录接入前，开发和测试共用同一位虚构申请人。其他环境缺少身份时由守卫拒绝请求。
export const FIXED_APPLICANT_ID = '019aaf98-f000-7000-8000-000000000001'

export const applicantIdProvider: ValueProvider<ApplicantIdResolver> = {
  provide: APPLICANT_ID_RESOLVER,
  useValue: () => {
    const environment = process.env.NODE_ENV
    if (environment === 'development' || environment === 'test') return FIXED_APPLICANT_ID
    return undefined
  },
}

@Injectable()
export class ApplicantGuard implements CanActivate {
  constructor(@Inject(APPLICANT_ID_RESOLVER) private readonly resolve: ApplicantIdResolver) {}

  canActivate(context: ExecutionContext): boolean {
    const applicantId = this.resolve()
    if (!applicantId) throw new UnauthorizedException('缺少申请人身份')

    // 身份只存放在当前请求上，避免同时到达的请求共享同一个申请人变量。
    context.switchToHttp().getRequest<ApplicantRequest>().applicantId = applicantId
    return true
  }
}

export const ApplicantId = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { applicantId } = context.switchToHttp().getRequest<ApplicantRequest>()
  // 即使路由漏配守卫，也不能把空身份传给数据库查询。
  if (!applicantId) throw new UnauthorizedException('缺少申请人身份')
  return applicantId
})
