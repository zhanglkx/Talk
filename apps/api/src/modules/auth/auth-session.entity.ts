import { CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, Column } from 'typeorm'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

@Entity('auth_sessions')
export class AuthSessionEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_auth_sessions' })
  id: string

  @Column({ name: 'employee_id', type: 'uuid' })
  employeeId: string

  @ManyToOne(() => EmployeeEntity, { nullable: false, onUpdate: 'CASCADE' })
  @JoinColumn({ name: 'employee_id', foreignKeyConstraintName: 'fk_auth_sessions_employee' })
  employee: EmployeeEntity

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null
}
