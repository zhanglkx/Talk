import { EmployeeRoleEntity } from '@/modules/rbac/employee-role.entity.js'
import { PermissionEntity } from '@/modules/rbac/permission.entity.js'
import { PermissionService } from '@/modules/rbac/permission.service.js'
import { RolePermissionEntity } from '@/modules/rbac/role-permission.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PermissionEntity,
      RoleEntity,
      RolePermissionEntity,
      EmployeeRoleEntity,
    ]),
  ],
  providers: [PermissionService],
  exports: [PermissionService],
})
export class RbacModule {}
