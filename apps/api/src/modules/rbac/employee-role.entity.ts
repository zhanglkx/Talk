import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'

@Entity('employee_roles')
export class EmployeeRoleEntity {
  // 一个员工可以兼任多个角色，同一对员工和角色只记录一次。
  @PrimaryColumn({
    type: 'uuid',
    name: 'employee_id',
    primaryKeyConstraintName: 'pk_employee_roles',
  })
  employeeId: string

  @PrimaryColumn({
    type: 'uuid',
    name: 'role_id',
    primaryKeyConstraintName: 'pk_employee_roles',
  })
  roleId: string

  @ManyToOne(() => EmployeeEntity, { nullable: false })
  @JoinColumn({ name: 'employee_id', foreignKeyConstraintName: 'fk_employee_roles_employee' })
  employee: EmployeeEntity

  @ManyToOne(() => RoleEntity, { nullable: false })
  @JoinColumn({ name: 'role_id', foreignKeyConstraintName: 'fk_employee_roles_role' })
  role: RoleEntity
}
