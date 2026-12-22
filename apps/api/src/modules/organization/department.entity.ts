import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation, Unique } from 'typeorm'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

@Entity({ name: 'departments' })
@Unique('uq_departments_name', ['name'])
export class DepartmentEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_departments' })
  id: string

  @Column({ type: 'varchar', length: 100 })
  name: string

  // 新部门可以暂时没有主管，读取主管编号无需查询员工表。
  @Column({ name: 'manager_id', type: 'uuid', nullable: true })
  managerId: string | null

  // manager 与 managerId 共用一列。一对一关系会为该列生成唯一约束。
  // 未加载关联时 manager 为 undefined，加载后没有主管则为 null。
  @OneToOne(() => EmployeeEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'manager_id', foreignKeyConstraintName: 'fk_departments_manager' })
  manager?: Relation<EmployeeEntity> | null
}
