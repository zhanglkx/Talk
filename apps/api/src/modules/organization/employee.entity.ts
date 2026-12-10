import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, Unique } from 'typeorm'

@Entity({ name: 'employees' })
@Unique('uq_employees_uid', ['uid'])
export class EmployeeEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_employees' })
  id: string

  @Column({ type: 'varchar', length: 100 })
  account: string

  @Column({ type: 'varchar', length: 100 })
  uid: string

  @Column({ name: 'password_hash', type: 'text', select: false })
  passwordHash: string

  @Column({ type: 'varchar', length: 100, name: 'user_name' })
  userName: string

  @Column({ type: 'boolean', default: true })
  enabled: boolean

  @Column({ type: 'uuid', name: 'department_id' })
  departmentId: string

  @ManyToOne(() => DepartmentEntity, { nullable: false, onDelete: 'RESTRICT', onUpdate: 'CASCADE' })
  @JoinColumn({ name: 'department_id', foreignKeyConstraintName: 'fk_employees_department' })
  department: DepartmentEntity
}
