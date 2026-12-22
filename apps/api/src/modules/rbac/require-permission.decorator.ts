import { SetMetadata } from '@nestjs/common'

export type PermissionCode =
  | 'expense_type:read'
  | 'expense_type:create'
  | 'expense_type:update'
  | 'expense_type:disable'
  | 'expense_type:enable'
  | 'department:read'
  | 'department:create'
  | 'department:update'
  | 'department:set_manager'
  | 'role:assign'

export const REQUIRED_PERMISSION_KEY = 'requiredPermission'

export const RequirePermission = (permission: PermissionCode) =>
  SetMetadata(REQUIRED_PERMISSION_KEY, permission)
