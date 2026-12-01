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

export const APPLICANT_ID_RESOLVER = Symbol('APPLICANT_ID_RESOLVER')

// A1 会以 test 模式连接专用库做浏览器验收，需要和本地开发使用同一个虚构申请人。
const FIXED_APPLICANT_ID = '019aaf98-f000-7000-8000-000000000001'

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

    context.switchToHttp().getRequest<ApplicantRequest>().applicantId = applicantId
    return true
  }
}

export const ApplicantId = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { applicantId } = context.switchToHttp().getRequest<ApplicantRequest>()
  if (!applicantId) throw new UnauthorizedException('缺少申请人身份')
  return applicantId
})
