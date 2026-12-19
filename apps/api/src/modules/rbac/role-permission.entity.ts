import { PermissionEntity } from '@/modules/rbac/permission.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'
import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm'

@Entity('role_permissions')
export class RolePermissionEntity {
  @PrimaryColumn({
    type: 'uuid',
    name: 'role_id',
    primaryKeyConstraintName: 'pk_role_permissions',
  })
  roleId: string

  @PrimaryColumn({
    type: 'uuid',
    name: 'permission_id',
    primaryKeyConstraintName: 'pk_role_permissions',
  })
  permissionId: string

  @ManyToOne(() => PermissionEntity, { nullable: false })
  @JoinColumn({ name: 'permission_id', foreignKeyConstraintName: 'fk_role_permissions_permission' })
  permission: PermissionEntity

  @ManyToOne(() => RoleEntity, { nullable: false })
  @JoinColumn({ name: 'role_id', foreignKeyConstraintName: 'fk_role_permissions_role' })
  roles: RoleEntity

  @Column({ type: 'boolean', nullable: false, default: false, name: 'is_required' })
  isRequired: boolean
}
