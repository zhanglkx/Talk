import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, Unique } from 'typeorm'
import type { Relation } from 'typeorm'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'

@Entity({ name: 'employees' })
// 停用只改变 enabled，数据库的唯一约束仍然保留该员工的登录账号。
@Unique('uq_employees_uid', ['uid'])
export class EmployeeEntity {
  // 草稿用这个稳定的主键标识申请人，登录时填写的 uid 是另一个字段。
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_employees' })
  id: string

  @Column({ type: 'varchar', length: 100 })
  uid: string

  // 普通查询默认不取密码哈希。显式选出后仍须从返回给前端的数据中排除。
  @Column({ name: 'password_hash', type: 'text', select: false })
  passwordHash: string

  @Column({ type: 'varchar', length: 100, name: 'user_name' })
  userName: string

  @Column({ type: 'boolean', default: true })
  enabled: boolean

  @Column({ type: 'boolean', default: false, name: 'has_changed_initial_password' })
  hasChangedInitialPassword: boolean

  @Column({ type: 'uuid', name: 'department_id' })
  departmentId: string

  // departmentId 和 department 共用 department_id。只需要部门 ID 时无需联表。
  // 保留仍有员工的部门，防止删除部门时连带删除员工或让员工失去归属。
  // 两个实体互相引用，用 Relation 避免加载时提前读取尚未初始化的部门类。
  @ManyToOne(() => DepartmentEntity, { nullable: false, onDelete: 'RESTRICT', onUpdate: 'CASCADE' })
  @JoinColumn({ name: 'department_id', foreignKeyConstraintName: 'fk_employees_department' })
  department: Relation<DepartmentEntity>
}
