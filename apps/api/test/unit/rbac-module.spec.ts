import { ModuleRef } from '@nestjs/core'
import { Test, type TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { DataSource, type EntityMetadata, getMetadataArgsStorage } from 'typeorm'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { OrganizationModule } from '@/modules/organization/organization.module.js'
import { EmployeeRoleEntity } from '@/modules/rbac/employee-role.entity.js'
import { PermissionEntity } from '@/modules/rbac/permission.entity.js'
import { RolePermissionEntity } from '@/modules/rbac/role-permission.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'
import { apiWithoutDatabase } from '../support/http.js'
import { offlineTypeOrmModule } from '../support/offline-typeorm.js'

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

describe('角色权限模块注册', () => {
  let moduleRef: TestingModule

  beforeAll(async () => {
    // 模块注册出错时，仍能独立验证四个实体的映射。
    const { RbacModule } = await import('@/modules/rbac/rbac.module.js')
    moduleRef = await Test.createTestingModule({
      imports: [offlineTypeOrmModule(), OrganizationModule, RbacModule],
    }).compile()
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    await moduleRef?.close()
  })

  for (const entity of [RoleEntity, PermissionEntity, EmployeeRoleEntity, RolePermissionEntity]) {
    it(`RbacModule 注册 ${entity.name} 和对应的仓库`, () => {
      const db = moduleRef.get(DataSource)
      expect(db.options.entities).toContain(entity)
      expect(moduleRef.get(getRepositoryToken(entity))).toBe(db.getRepository(entity))
    })
  }

  it('组织与角色权限模块注册的实体能一起构建映射，各自对应独立的表', async () => {
    // manualInitialization 会跳过元数据校验，能注入仓库仍可能缺少主键或关联目标。
    const db = new OfflineDataSource(moduleRef.get(DataSource).options)
    await db.buildMappings()
    const tables = db.entityMetadatas.map((entity) => entity.tablePath)
    expect(tables).toEqual([...new Set(tables)])
  })

  it('实际应用加载 RbacModule', async () => {
    const { RbacModule } = await import('@/modules/rbac/rbac.module.js')
    const builder = await apiWithoutDatabase()
    const app = await builder.compile()
    try {
      expect(() => app.select(RbacModule)).not.toThrow()
    } finally {
      await app.close()
    }
  })
})

it('报销类型模块能用角色权限模块导出的服务创建权限守卫', async () => {
  const { ExpenseTypesModule } = await import('@/modules/expense-types/expense-types.module.js')
  const { PermissionGuard } = await import('@/modules/rbac/permission.guard.js')
  const app = await Test.createTestingModule({
    imports: [offlineTypeOrmModule(), ExpenseTypesModule],
  }).compile()
  try {
    // 限定在调用方创建守卫，全局查找服务会漏掉未导出的问题。
    const consumer = app.select(ExpenseTypesModule).get(ModuleRef, { strict: true })
    await expect(consumer.create(PermissionGuard)).resolves.toBeInstanceOf(PermissionGuard)
  } finally {
    await app.close()
  }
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

describe('角色权限关联实体', () => {
  // 联合主键声明有误时，TypeORM 会终止构建。先分别检查各列，最后验证实际外键。
  const storage = getMetadataArgsStorage()
  const columns = storage.filterColumns(RolePermissionEntity)

  it('导出 RolePermissionEntity', () => {
    expect(RolePermissionEntity.name).toBe('RolePermissionEntity')
  })

  it('映射到 role_permissions 表', () => {
    expect(storage.filterTables(RolePermissionEntity)).toMatchObject([{ name: 'role_permissions' }])
  })

  it.each([
    ['roleId', 'role_id'],
    ['permissionId', 'permission_id'],
  ])('%s 映射到非空 UUID 列 %s', (property, name) => {
    const column = columns.find((item) => item.propertyName === property)
    expect(column?.options).toMatchObject({ type: 'uuid', name })
    expect(column?.options.nullable).not.toBe(true)
  })

  it('只有角色和权限 ID 组成联合主键，两列共用一个约束名', () => {
    const primary = columns.filter((column) => column.options.primary)
    expect(primary.map((column) => column.options.name)).toEqual(['role_id', 'permission_id'])
    expect(primary[0].options.primaryKeyConstraintName).toBe(
      primary[1].options.primaryKeyConstraintName,
    )
  })

  it('isRequired 映射到非空布尔列 is_required，默认允许撤销授权', () => {
    const flag = columns.find((column) => column.propertyName === 'isRequired')
    expect(flag?.options).toMatchObject({ name: 'is_required', type: 'boolean', default: false })
    expect(flag?.options.nullable).not.toBe(true)
  })

  it('两条外键复用主键列，角色和权限各自都可以出现在多条授权里', async () => {
    const db = new OfflineDataSource({
      type: 'postgres',
      entities: [RoleEntity, PermissionEntity, RolePermissionEntity],
    })
    await db.buildMappings()
    const grant = db.getMetadata(RolePermissionEntity)
    expect(grant.columns.map((column) => column.databaseName).sort()).toEqual([
      'is_required',
      'permission_id',
      'role_id',
    ])
    expect(uniqueKeys(grant)).not.toContainEqual(['role_id'])
    expect(uniqueKeys(grant)).not.toContainEqual(['permission_id'])
    expect(grant.foreignKeys).toHaveLength(2)
    for (const [column, target] of [
      ['role_id', 'roles'],
      ['permission_id', 'permissions'],
    ]) {
      const key = grant.foreignKeys.find((item) => item.columnNames[0] === column)
      expect(key?.columnNames).toEqual([column])
      expect(key?.referencedEntityMetadata.tableName).toBe(target)
      expect(key?.referencedColumnNames).toEqual(['id'])
    }
  })
})
