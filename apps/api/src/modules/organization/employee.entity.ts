import { Column, Entity, PrimaryColumn, Unique } from 'typeorm'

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
}
