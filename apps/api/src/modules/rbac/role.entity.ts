import { Column, Entity, PrimaryColumn, Unique } from 'typeorm'

@Entity('roles')
@Unique('uq_roles_code', ['code'])
@Unique('uq_roles_name', ['name'])
export class RoleEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_roles' })
  id: string

  @Column({ type: 'varchar' })
  code: string

  @Column({ type: 'varchar' })
  name: string

  @Column({ type: 'boolean', default: true })
  enabled: boolean
}
