import { getMetadataArgsStorage } from 'typeorm'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

describe('员工实体', () => {
  it('首次改密状态映射到非空布尔列，默认未改密', () => {
    const column = getMetadataArgsStorage()
      .filterColumns(EmployeeEntity)
      .find(({ propertyName }) => propertyName === 'hasChangedInitialPassword')

    expect(column?.options).toMatchObject({
      name: 'has_changed_initial_password',
      type: 'boolean',
      default: false,
    })
    // TypeORM 的普通列未指定 nullable 时默认非空。
    expect(column?.options.nullable).not.toBe(true)
  })
})
