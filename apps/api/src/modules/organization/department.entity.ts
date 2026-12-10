import { Column, Entity, PrimaryColumn } from 'typeorm'

@Entity({ name: 'departments' })
export class DepartmentEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_departments' })
  id: string

  @Column({ type: 'varchar', length: 100 })
  name: string
}
