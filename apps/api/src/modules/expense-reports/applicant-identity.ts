import { createParamDecorator, UnauthorizedException, type ExecutionContext } from '@nestjs/common'
import type { AuthRequest } from '@/common/request-context.js'

// 登录接入前，开发和测试共用同一位虚构申请人。其他环境缺少身份时由守卫拒绝请求。
export const FIXED_APPLICANT_ID = '019aaf98-f000-7000-8000-000000000001'

export const ApplicantId = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { employeeId } = context.switchToHttp().getRequest<AuthRequest>()

  if (!employeeId) {
    throw new UnauthorizedException('缺少申请人身份')
  }

  return employeeId
})
