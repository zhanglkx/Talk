import { createParamDecorator, UnauthorizedException, type ExecutionContext } from '@nestjs/common'
import type { AuthRequest } from '@/common/request-context.js'

export const ApplicantId = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { employeeId } = context.switchToHttp().getRequest<AuthRequest>()

  if (!employeeId) {
    throw new UnauthorizedException('缺少申请人身份')
  }

  return employeeId
})
