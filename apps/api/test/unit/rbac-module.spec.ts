import { DataSource, type EntityMetadata } from 'typeorm'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { EmployeeRoleEntity } from '@/modules/rbac/employee-role.entity.js'
import { PermissionEntity } from '@/modules/rbac/permission.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'

// 只运行 TypeORM 的实体映射校验，不连接数据库。
class OfflineDataSource extends DataSource {
  async buildMappings() {
    await this.buildMetadatas()
  }
}

function uniqueKeys(entity: EntityMetadata) {
  const keys = [
    ...entity.uniques,
    ...entity.indices.filter((index) => index.isUnique && !index.where),
  ]
  return keys.map((key) => key.columns.map((column) => column.databaseName))
}

describe('角色实体', () => {
  let role: EntityMetadata

  beforeAll(async () => {
    const db = new OfflineDataSource({ type: 'postgres', entities: [RoleEntity] })
    await db.buildMappings()
    role = db.getMetadata(RoleEntity)
  })

  it('以 id 为 UUID 主键', () => {
    expect(role.primaryColumns).toMatchObject([{ databaseName: 'id', type: 'uuid' }])
  })

  it('映射到 roles 表', () => {
    expect(role.tableName).toBe('roles')
  })

  it('初始化角色只需填写 id、code 和 name', () => {
    const required = role.columns.filter(
      (column) => !column.isNullable && !column.isGenerated && column.default === undefined,
    )
    expect(required.map((column) => column.databaseName).sort()).toEqual(['code', 'id', 'name'])
  })

  it.each(['code', 'name'])('%s 是单独唯一的非空字符串，停用后也不能重复', (name) => {
    const column = role.findColumnWithDatabaseName(name)
    expect(column).toMatchObject({ type: 'varchar', isNullable: false })
    expect(uniqueKeys(role)).toContainEqual([name])
  })

  it('角色默认启用，启用状态不能为空', () => {
    expect(role.findColumnWithDatabaseName('enabled')).toMatchObject({
      type: 'boolean',
      isNullable: false,
      default: true,
    })
  })
})

describe('权限实体', () => {
  let permission: EntityMetadata

  beforeAll(async () => {
    const db = new OfflineDataSource({ type: 'postgres', entities: [PermissionEntity] })
    await db.buildMappings()
    permission = db.getMetadata(PermissionEntity)
  })

  it('映射到 permissions 表', () => {
    expect(permission.tableName).toBe('permissions')
  })

  it('以 id 为 UUID 主键', () => {
    expect(permission.primaryColumns).toMatchObject([{ databaseName: 'id', type: 'uuid' }])
  })

  it('权限编码非空且单独唯一，停用后仍然保留编码', () => {
    expect(permission.findColumnWithDatabaseName('code')).toMatchObject({
      type: 'varchar',
      isNullable: false,
    })
    expect(uniqueKeys(permission)).toContainEqual(['code'])
  })

  it('展示名称是非空字符串', () => {
    expect(permission.findColumnWithDatabaseName('name')).toMatchObject({
      type: 'varchar',
      isNullable: false,
    })
  })

  it('权限默认启用', () => {
    expect(permission.findColumnWithDatabaseName('enabled')).toMatchObject({
      type: 'boolean',
      isNullable: false,
      default: true,
    })
  })

  it('isCore 映射到 is_core，默认是非核心权限', () => {
    expect(permission.findColumnWithPropertyName('isCore')).toMatchObject({
      databaseName: 'is_core',
      type: 'boolean',
      isNullable: false,
      default: false,
    })
  })
})

describe('员工角色关联实体', () => {
  let assignment: EntityMetadata

  beforeAll(async () => {
    const db = new OfflineDataSource({
      type: 'postgres',
      entities: [DepartmentEntity, EmployeeEntity, RoleEntity, EmployeeRoleEntity],
    })
    await db.buildMappings()
    assignment = db.getMetadata(EmployeeRoleEntity)
  })

  it('使用独立的 employee_roles 表', () => {
    expect(assignment.tableName).toBe('employee_roles')
  })

  it.each([
    ['employeeId', 'employee_id'],
    ['roleId', 'role_id'],
  ])('%s 映射到非空 UUID 列 %s', (property, name) => {
    expect(assignment.findColumnWithPropertyName(property)).toMatchObject({
      databaseName: name,
      type: 'uuid',
      isNullable: false,
    })
  })

  it('员工和角色 ID 一起标识一条分配记录', () => {
    expect(assignment.primaryColumns).toMatchObject([
      { databaseName: 'employee_id', primaryKeyConstraintName: 'pk_employee_roles' },
      { databaseName: 'role_id', primaryKeyConstraintName: 'pk_employee_roles' },
    ])
  })

  it('员工可以兼任多个角色，同一个角色也可以分给多人', () => {
    expect(uniqueKeys(assignment)).not.toContainEqual(['employee_id'])
    expect(uniqueKeys(assignment)).not.toContainEqual(['role_id'])
  })

  it('两条外键复用主键列，分别指向员工和角色的 id', () => {
    expect(assignment.columns.map((column) => column.databaseName).sort()).toEqual([
      'employee_id',
      'role_id',
    ])
    const keys = assignment.foreignKeys.map((key) => ({
      columns: key.columnNames,
      table: key.referencedEntityMetadata.tableName,
      references: key.referencedColumnNames,
    }))
    expect(keys).toHaveLength(2)
    expect(keys).toContainEqual({
      columns: ['employee_id'],
      table: 'employees',
      references: ['id'],
    })
    expect(keys).toContainEqual({ columns: ['role_id'], table: 'roles', references: ['id'] })
  })
})
