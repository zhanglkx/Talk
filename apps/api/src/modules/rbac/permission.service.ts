import { EmployeeRoleEntity } from '@/modules/rbac/employee-role.entity.js'
import { PermissionEntity } from '@/modules/rbac/permission.entity.js'
import { PermissionCode } from '@/modules/rbac/require-permission.decorator.js'
import { RolePermissionEntity } from '@/modules/rbac/role-permission.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'
import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

@Injectable()
export class PermissionService {
  constructor(@InjectDataSource() private readonly datasource: DataSource) {}

  hasPermission(employeeId: string, permission: PermissionCode): Promise<boolean> {
    return this.datasource
      .createQueryBuilder(EmployeeRoleEntity, 'employeeRole')
      .innerJoin(RoleEntity, 'role', 'employeeRole.roleId = role.id')
      .innerJoin(RolePermissionEntity, 'rolePermission', 'role.id = rolePermission.roleId')
      .innerJoin(PermissionEntity, 'permission', 'rolePermission.permissionId = permission.id')
      .where('employeeRole.employeeId = :employeeId', { employeeId })
      .andWhere('role.enabled = true')
      .andWhere('permission.code = :permissionCode', { permissionCode: permission })
      .andWhere('permission.enabled = true')
      .getExists()
  }
}
