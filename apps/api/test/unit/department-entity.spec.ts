import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { OfflineDataSource, uniqueKeys } from '../support/offline-typeorm.js'

describe('部门实体', () => {
  const source = new OfflineDataSource({
    type: 'postgres',
    entities: [DepartmentEntity, EmployeeEntity],
  })

  beforeAll(() => source.buildMappings())

  it('部门名独立唯一，约束名可用于识别重名错误', () => {
    const department = source.getMetadata(DepartmentEntity)
    const constraint = department.uniques.find((key) => key.name === 'uq_departments_name')
    expect(constraint?.columns.map((column) => column.databaseName)).toEqual(['name'])
  })

  it('允许主管空缺，主管编号与一对一关联共用同一列', () => {
    const department = source.getMetadata(DepartmentEntity)
    const managerId = department.findColumnWithPropertyName('managerId')
    const manager = department.findRelationWithPropertyPath('manager')
    expect(managerId).toMatchObject({ databaseName: 'manager_id', type: 'uuid', isNullable: true })
    expect(manager).toMatchObject({ isOneToOneOwner: true, isNullable: true })
    expect(manager?.joinColumns).toHaveLength(1)
    expect(manager?.joinColumns[0]).toBe(managerId)
    expect(uniqueKeys(department).filter((key) => key.includes('manager_id'))).toEqual([
      ['manager_id'],
    ])
  })

  it('删除主管员工时只清空主管，保留部门', () => {
    const department = source.getMetadata(DepartmentEntity)
    expect(department.foreignKeys).toMatchObject([
      {
        columnNames: ['manager_id'],
        referencedEntityMetadata: { tableName: 'employees' },
        referencedColumnNames: ['id'],
        onDelete: 'SET NULL',
      },
    ])
  })

  it('员工仍必须归属一个部门，允许多人同属一个部门', () => {
    const employee = source.getMetadata(EmployeeEntity)
    const departmentId = employee.findColumnWithPropertyName('departmentId')
    const department = employee.findRelationWithPropertyPath('department')
    expect(departmentId).toMatchObject({ databaseName: 'department_id', isNullable: false })
    expect(department).toMatchObject({ isManyToOne: true, onDelete: 'RESTRICT' })
    expect(department?.joinColumns[0]).toBe(departmentId)
    expect(uniqueKeys(employee)).not.toContainEqual(['department_id'])
  })
})
