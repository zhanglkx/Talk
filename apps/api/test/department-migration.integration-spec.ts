import { randomUUIDv7 } from 'node:crypto'
import { DataSource, type QueryRunner } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { AddEmployeeInitialPasswordStatus1797498204967 } from '@/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.js'
import { CreateRbacTables1797692419263 } from '@/database/migrations/1797692419263-CreateRbacTables.js'
import { AddDepartmentManagerAndPermissions1797948623377 } from '@/database/migrations/1797948623377-AddDepartmentManagerAndPermissions.js'

describe('部门主管与初始权限迁移（PostgreSQL）', () => {
  const migration = new AddDepartmentManagerAndPermissions1797948623377()
  let db: DataSource
  let runner: QueryRunner

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    db = new DataSource({ type: 'postgres', ...readTestDatabaseConnection(process.env) })
    await db.initialize()
  })

  beforeEach(async () => {
    runner = db.createQueryRunner()
    await runner.startTransaction()
    // 旧表和回滚操作都限制在当前事务新建的空间里。
    const schema = `department_${randomUUIDv7().replaceAll('-', '')}`
    await runner.query(`CREATE SCHEMA "${schema}"`)
    await runner.query(`SET LOCAL search_path TO "${schema}"`)
    expect(await runner.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
    await new CreateDepartmentsAndEmployees1797058223246().up(runner)
    await new AddEmployeeInitialPasswordStatus1797498204967().up(runner)
    await new CreateRbacTables1797692419263().up(runner)
  })

  afterEach(async () => {
    try {
      if (runner.isTransactionActive) await runner.rollbackTransaction()
    } finally {
      await runner.release()
    }
  })

  afterAll(async () => {
    if (db?.isInitialized) await db.destroy()
  })

  async function prepareDepartmentsAndEmployee() {
    await runner.query(
      "INSERT INTO departments (id, name) VALUES (uuidv7(), '甲部'), (uuidv7(), '乙部')",
    )
    await runner.query(`
      INSERT INTO employees (id, uid, password_hash, user_name, department_id)
      SELECT uuidv7(), 'fixture', 'fixture', '测试员工', id FROM departments WHERE name = '甲部'
    `)
  }

  it('空库只给管理员四项部门权限，查询部门和任命主管必须保留', async () => {
    await migration.up(runner)
    const grants = await runner.query(`
      SELECT p.code, p.enabled, p.is_core, r.code AS role, rp.is_required
      FROM permissions p
      LEFT JOIN role_permissions rp ON rp.permission_id = p.id
      LEFT JOIN roles r ON r.id = rp.role_id
      WHERE p.code LIKE 'department:%'
    `)
    expect(grants).toHaveLength(4)
    for (const action of ['read', 'set_manager', 'create', 'update']) {
      const required = action === 'read' || action === 'set_manager'
      expect(grants).toContainEqual({
        code: `department:${action}`,
        enabled: true,
        is_core: required,
        role: 'ADMIN',
        is_required: required,
      })
    }
  })

  it('升级、回滚、再升级均保留原部门、员工及既有授权，主管初始为空', async () => {
    await prepareDepartmentsAndEmployee()
    await runner.query(`
      INSERT INTO employee_roles SELECT e.id, r.id FROM employees e CROSS JOIN roles r WHERE r.code = 'ADMIN'
    `)
    // 同一前缀下的其他权限必须原样保留，回滚不能按前缀批量删除。
    await runner.query(
      "INSERT INTO permissions (id, code, name) VALUES (uuidv7(), 'department:other', '测试权限')",
    )
    await runner.query(`
      INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
      WHERE r.code = 'FINANCE' AND p.code = 'department:other'
    `)
    const departments = () => runner.query('SELECT id, name FROM departments ORDER BY id')
    const employees = () => runner.query('SELECT * FROM employees ORDER BY id')
    const roles = () => runner.query('SELECT * FROM employee_roles ORDER BY employee_id, role_id')
    const permissions = () => runner.query('SELECT * FROM permissions ORDER BY id')
    const grants = () =>
      runner.query('SELECT * FROM role_permissions ORDER BY role_id, permission_id')
    const original = {
      departments: await departments(),
      employees: await employees(),
      roles: await roles(),
      permissions: await permissions(),
      grants: await grants(),
    }

    for (const step of ['up', 'down', 'up'] as const) {
      await migration[step](runner)
      expect(await departments()).toEqual(original.departments)
      expect(await employees()).toEqual(original.employees)
      expect(await roles()).toEqual(original.roles)
      if (step === 'up') {
        expect(await runner.query('SELECT manager_id FROM departments')).toEqual([
          { manager_id: null },
          { manager_id: null },
        ])
        const upgradedPermissions = await permissions()
        const upgradedGrants = await grants()
        expect(upgradedPermissions).toHaveLength(original.permissions.length + 4)
        expect(upgradedGrants).toHaveLength(original.grants.length + 4)
        expect(upgradedPermissions).toEqual(expect.arrayContaining(original.permissions))
        expect(upgradedGrants).toEqual(expect.arrayContaining(original.grants))
        await runner.query(
          "UPDATE departments SET manager_id = (SELECT id FROM employees) WHERE name = '甲部'",
        )
      } else {
        expect(await permissions()).toEqual(original.permissions)
        expect(await grants()).toEqual(original.grants)
        expect(await runner.query('SELECT * FROM departments ORDER BY id')).toEqual(
          original.departments,
        )
        // 回滚后名称也应恢复成可重复，用保存点撤销测试插入后再升级。
        await runner.query('SAVEPOINT duplicate_name')
        await runner.query("INSERT INTO departments (id, name) VALUES (uuidv7(), '甲部')")
        await runner.query('ROLLBACK TO SAVEPOINT duplicate_name')
      }
    }
  })

  it('旧部门重名时整次迁移回滚，不擅自改名或丢行', async () => {
    await runner.query("INSERT INTO departments VALUES (uuidv7(), '同名部'), (uuidv7(), '同名部')")
    const before = await runner.query('SELECT * FROM departments ORDER BY id')
    await expect(runner.manager.transaction(() => migration.up(runner))).rejects.toMatchObject({
      driverError: { code: '23505', constraint: 'uq_departments_name' },
    })
    expect(await runner.query('SELECT * FROM departments ORDER BY id')).toEqual(before)
    expect(await runner.query("SELECT id FROM permissions WHERE code LIKE 'department:%'")).toEqual(
      [],
    )
  })

  it.each([
    ['缺失', "UPDATE roles SET code = 'TEST_ROLE' WHERE code = 'ADMIN'"],
    ['停用', "UPDATE roles SET enabled = false WHERE code = 'ADMIN'"],
  ])('管理员角色%s时拒绝升级，避免产生无效授权', async (_, setup) => {
    await runner.query(setup)
    await expect(runner.manager.transaction(() => migration.up(runner))).rejects.toThrow('ADMIN')
    expect(await runner.query("SELECT id FROM permissions WHERE code LIKE 'department:%'")).toEqual(
      [],
    )
  })

  it('最后一项权限已存在，回滚本次已写的表结构、权限与授权', async () => {
    await runner.query(
      "INSERT INTO permissions (id, code, name) VALUES (uuidv7(), 'department:set_manager', '旧权限')",
    )
    const permissions = await runner.query('SELECT * FROM permissions ORDER BY id')
    const grants = await runner.query('SELECT * FROM role_permissions ORDER BY permission_id')
    await expect(runner.manager.transaction(() => migration.up(runner))).rejects.toMatchObject({
      driverError: { code: '23505', constraint: 'uq_permissions_code' },
    })
    expect(await runner.query('SELECT * FROM permissions ORDER BY id')).toEqual(permissions)
    expect(await runner.query('SELECT * FROM role_permissions ORDER BY permission_id')).toEqual(
      grants,
    )
    expect(
      await runner.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'departments' AND column_name = 'manager_id'
    `),
    ).toEqual([])
  })

  it('拒绝任命不存在的员工', async () => {
    await migration.up(runner)
    await expect(
      runner.query(`
      INSERT INTO departments (id, name, manager_id) VALUES (uuidv7(), '甲部', uuidv7())
    `),
    ).rejects.toMatchObject({
      driverError: { code: '23503', constraint: 'fk_departments_manager' },
    })
  })

  it('同一员工不能主管两个部门，删除该员工后部门保留且主管清空', async () => {
    await migration.up(runner)
    await prepareDepartmentsAndEmployee()
    await runner.query(
      "UPDATE departments SET manager_id = (SELECT id FROM employees) WHERE name = '甲部'",
    )
    await expect(
      runner.manager.transaction((manager) =>
        manager.query(
          "UPDATE departments SET manager_id = (SELECT id FROM employees) WHERE name = '乙部'",
        ),
      ),
    ).rejects.toMatchObject({
      driverError: { code: '23505', constraint: 'uq_departments_manager_id' },
    })
    await runner.query("DELETE FROM employees WHERE uid = 'fixture'")
    expect(await runner.query('SELECT manager_id FROM departments')).toEqual([
      { manager_id: null },
      { manager_id: null },
    ])
  })
})
