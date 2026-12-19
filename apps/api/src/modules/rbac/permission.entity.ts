import { Column, Entity, PrimaryColumn, Unique } from 'typeorm'

@Entity('permissions')
@Unique('uq_permissions_code', ['code'])
export class PermissionEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_permissions' })
  id: string

  @Column({ type: 'varchar' })
  code: string

  @Column({ type: 'varchar' })
  name: string

  @Column({ type: 'boolean', nullable: false, default: true })
  enabled: boolean

  @Column({ type: 'boolean', nullable: false, default: false, name: 'is_core' })
  isCore: boolean
}
