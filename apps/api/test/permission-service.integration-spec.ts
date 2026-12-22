import { randomUUIDv7 } from 'node:crypto'
import { DataSource } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { AddEmployeeInitialPasswordStatus1797498204967 } from '@/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.js'
import { CreateRbacTables1797692419263 } from '@/database/migrations/1797692419263-CreateRbacTables.js'
import { AddDepartmentManagerAndPermissions1797948623377 } from '@/database/migrations/1797948623377-AddDepartmentManagerAndPermissions.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { EmployeeRoleEntity } from '@/modules/rbac/employee-role.entity.js'
import { PermissionEntity } from '@/modules/rbac/permission.entity.js'
import { PermissionService } from '@/modules/rbac/permission.service.js'
import { RolePermissionEntity } from '@/modules/rbac/role-permission.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'
import { insertLegacyDepartment } from './support/legacy-department.js'

describe('员工当前生效的权限（PostgreSQL）', () => {
  // 服务可以自行取连接，确保所有连接都只能访问这组测试创建的表。
  const schema = `permission_${randomUUIDv7().replaceAll('-', '')}`
  const db = new DataSource({
    type: 'postgres',
    ...readTestDatabaseConnection(process.env),
    schema,
    extra: { options: `-c search_path=${schema}` },
    entities: [
      DepartmentEntity,
      EmployeeEntity,
      EmployeeRoleEntity,
      RoleEntity,
      RolePermissionEntity,
      PermissionEntity,
    ],
    synchronize: false,
  })
  const service = new PermissionService(db)
  const employee = randomUUIDv7()
  const admin = randomUUIDv7()
  let created = false
  let adminRole: string
  let createPermission: string

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    await db.initialize()
  })

  beforeEach(async () => {
    const runner = db.createQueryRunner()
    try {
      await runner.createSchema(schema)
      created = true
      expect(await runner.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
      await new CreateDepartmentsAndEmployees1797058223246().up(runner)
      await new AddEmployeeInitialPasswordStatus1797498204967().up(runner)
      const departmentId = randomUUIDv7()
      await insertLegacyDepartment(runner.manager, departmentId)
      await runner.manager.insert(
        EmployeeEntity,
        [employee, admin].map((id) => ({
          id,
          departmentId,
          uid: randomUUIDv7(),
          userName: '测试员工',
          passwordHash: 'test-hash',
          hasChangedInitialPassword: true,
        })),
      )
      // 迁移给两人授予基础角色，只给其中一人额外授予管理员。
      await new CreateRbacTables1797692419263().up(runner)
      await new AddDepartmentManagerAndPermissions1797948623377().up(runner)
      adminRole = (await runner.manager.findOneByOrFail(RoleEntity, { code: 'ADMIN' })).id
      createPermission = (
        await runner.manager.findOneByOrFail(PermissionEntity, { code: 'expense_type:create' })
      ).id
      await runner.manager.insert(EmployeeRoleEntity, { employeeId: admin, roleId: adminRole })
    } finally {
      await runner.release()
    }
  })

  afterEach(async () => {
    if (created) await db.query(`DROP SCHEMA "${schema}" CASCADE`)
    created = false
  })

  afterAll(async () => {
    if (db.isInitialized) await db.destroy()
  })

  it.each([
    ['普通员工查询', employee, 'expense_type:read', true],
    ['普通员工新增', employee, 'expense_type:create', false],
    ['管理员新增', admin, 'expense_type:create', true],
    ['没有员工角色关联的身份查询', randomUUIDv7(), 'expense_type:read', false],
  ] as const)('%s，预期返回布尔值', async (_, id, code, expected) => {
    await expect(service.hasPermission(id, code)).resolves.toBe(expected)
  })

  it.each([
    'department:read',
    'department:create',
    'department:update',
    'department:set_manager',
  ] as const)('初始只有管理员拥有 %s', async (code) => {
    await expect(service.hasPermission(admin, code)).resolves.toBe(true)
    await expect(service.hasPermission(employee, code)).resolves.toBe(false)
  })

  it('撤销个人管理员角色后，仍可查询但不能新增', async () => {
    await db.manager.delete(EmployeeRoleEntity, { employeeId: admin, roleId: adminRole })
    await expect(service.hasPermission(admin, 'expense_type:create')).resolves.toBe(false)
    await expect(service.hasPermission(admin, 'expense_type:read')).resolves.toBe(true)
  })

  it('兼任财务的员工可以查询报销类型，但不能新增', async () => {
    const finance = await db.manager.findOneByOrFail(RoleEntity, { code: 'FINANCE' })
    await db.manager.insert(EmployeeRoleEntity, { employeeId: employee, roleId: finance.id })
    await expect(service.hasPermission(employee, 'expense_type:read')).resolves.toBe(true)
    await expect(service.hasPermission(employee, 'expense_type:create')).resolves.toBe(false)
  })

  it('两个角色都授予查询权限时，撤掉额外授权仍能通过基础角色查询', async () => {
    const read = await db.manager.findOneByOrFail(PermissionEntity, { code: 'expense_type:read' })
    const extra = { roleId: adminRole, permissionId: read.id }
    await db.manager.insert(RolePermissionEntity, extra)
    await expect(service.hasPermission(admin, 'expense_type:read')).resolves.toBe(true)
    await db.manager.delete(RolePermissionEntity, extra)
    await expect(service.hasPermission(admin, 'expense_type:read')).resolves.toBe(true)
  })

  it('撤销角色的新增权限后，同一管理员仍可编辑', async () => {
    await db.manager.delete(RolePermissionEntity, {
      roleId: adminRole,
      permissionId: createPermission,
    })
    await expect(service.hasPermission(admin, 'expense_type:create')).resolves.toBe(false)
    await expect(service.hasPermission(admin, 'expense_type:update')).resolves.toBe(true)
  })

  it('停用新增权限后，管理员也不能新增', async () => {
    await db.manager.update(PermissionEntity, createPermission, { enabled: false })
    await expect(service.hasPermission(admin, 'expense_type:create')).resolves.toBe(false)
  })

  it('停用的角色不再提供权限，其他启用角色仍然有效', async () => {
    // 直接构造角色停用且关联残留的数据，验证读权限时会排除无效角色。
    await db.manager.update(RoleEntity, adminRole, { enabled: false })
    await expect(service.hasPermission(admin, 'expense_type:create')).resolves.toBe(false)
    await expect(service.hasPermission(admin, 'expense_type:read')).resolves.toBe(true)
  })
})
