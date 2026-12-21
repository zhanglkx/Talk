import { AuthRequest } from '@/common/request-context.js'
import { PermissionService } from '@/modules/rbac/permission.service.js'
import {
  PermissionCode,
  REQUIRED_PERMISSION_KEY,
} from '@/modules/rbac/require-permission.decorator.js'
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissionService: PermissionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const permission = this.reflector.get<PermissionCode | undefined>(
      REQUIRED_PERMISSION_KEY,
      //   context.getHandler() 表示当前请求即将执行的 Controller 方法。,
      // 这段意思是context.getHandler()上拿到REQUIRED_PERMISSION_KEY
      context.getHandler(),
    )

    const request = context.switchToHttp().getRequest<AuthRequest>()

    const employeeId = request.employeeId

    if (!permission || !employeeId) {
      return false
    }

    const allowed = await this.permissionService.hasPermission(employeeId, permission)
    if (!allowed) {
      throw new ForbiddenException({
        code: 40302,
        message: '没有操作权限',
      })
    }

    return true
  }
}
