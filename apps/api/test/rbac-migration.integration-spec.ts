import { randomUUIDv7 } from 'node:crypto'
import { DataSource, type QueryRunner } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { CreateExpenseTypes1793351626145 } from '@/database/migrations/1793351626145-CreateExpenseTypes.js'
import { NameExpenseTypesPrimaryKey1793353278841 } from '@/database/migrations/1793353278841-NameExpenseTypesPrimaryKey.js'
import { CreateExpenseReports1795613331721 } from '@/database/migrations/1795613331721-CreateExpenseReports.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { CreateAuthSessionsAndRefreshTokens1797391945077 } from '@/database/migrations/1797391945077-CreateAuthSessionsAndRefreshTokens.js'
import { AddEmployeeInitialPasswordStatus1797498204967 } from '@/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.js'
import { CreateRbacTables1797692419263 } from '@/database/migrations/1797692419263-CreateRbacTables.js'

describe('角色权限迁移（PostgreSQL）', () => {
  const migration = new CreateRbacTables1797692419263()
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
    // 只在本次事务的独立 schema 回放升级和回退，避免触碰 public 中的业务表。
    const schema = `rbac_${randomUUIDv7().replaceAll('-', '')}`
    await runner.query(`CREATE SCHEMA "${schema}"`)
    await runner.query(`SET LOCAL search_path TO "${schema}"`)
    expect(await runner.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
    await new CreateExpenseTypes1793351626145().up(runner)
    await new NameExpenseTypesPrimaryKey1793353278841().up(runner)
    await new CreateExpenseReports1795613331721().up(runner)
    await new CreateDepartmentsAndEmployees1797058223246().up(runner)
    await new CreateAuthSessionsAndRefreshTokens1797391945077().up(runner)
    await new AddEmployeeInitialPasswordStatus1797498204967().up(runner)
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

  it('空库初始化三个角色和六项授权，只有查询类型和分配角色受保护', async () => {
    await migration.up(runner)
    expect(await runner.query('SELECT code, enabled FROM roles ORDER BY code')).toEqual([
      { code: 'ADMIN', enabled: true },
      { code: 'EMPLOYEE', enabled: true },
      { code: 'FINANCE', enabled: true },
    ])
    expect(await runner.query('SELECT * FROM employee_roles')).toEqual([])
    const grants = await runner.query(`
      SELECT p.code, p.enabled, p.is_core, r.code AS role, rp.is_required
      FROM permissions p
      LEFT JOIN role_permissions rp ON rp.permission_id = p.id
      LEFT JOIN roles r ON r.id = rp.role_id
    `)
    expect(grants).toHaveLength(6)
    expect(grants).toContainEqual({
      code: 'expense_type:read',
      enabled: true,
      is_core: true,
      role: 'EMPLOYEE',
      is_required: true,
    })
    expect(grants).toContainEqual({
      code: 'role:assign',
      enabled: true,
      is_core: true,
      role: 'ADMIN',
      is_required: true,
    })
    for (const action of ['create', 'update', 'disable', 'enable']) {
      expect(grants).toContainEqual({
        code: `expense_type:${action}`,
        enabled: true,
        is_core: false,
        role: 'ADMIN',
        is_required: false,
      })
    }
  })

  it('升级和再次升级只给启用员工补基础角色，回退不改变员工与草稿归属', async () => {
    const active = randomUUIDv7()
    const disabled = randomUUIDv7()
    const department = randomUUIDv7()
    await runner.query("INSERT INTO departments (id, name) VALUES ($1, '测试部门')", [department])
    await runner.query(
      `
      INSERT INTO employees (id, uid, password_hash, user_name, enabled, department_id)
      VALUES ($1, 'active', 'fixture', '测试甲', true, $3),
             ($2, 'disabled', 'fixture', '测试乙', false, $3)
    `,
      [active, disabled, department],
    )
    await runner.query(`
      INSERT INTO expense_reports (id, applicant_id, reason, total_cents)
      SELECT uuidv7(), id, '测试草稿', 100 FROM employees
    `)
    const accounts = () => runner.query('SELECT * FROM employees ORDER BY id')
    const drafts = () => runner.query('SELECT id, applicant_id FROM expense_reports ORDER BY id')
    const before = await accounts()
    const owners = await drafts()

    for (const step of ['up', 'down', 'up'] as const) {
      await migration[step](runner)
      expect(await accounts()).toEqual(before)
      expect(await drafts()).toEqual(owners)
      if (step === 'down') {
        expect(
          await runner.query(`
          SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()
            AND table_name IN ('roles', 'permissions', 'employee_roles', 'role_permissions')
        `),
        ).toEqual([])
      } else {
        expect(
          await runner.query(`
          SELECT er.employee_id, r.code FROM employee_roles er JOIN roles r ON er.role_id = r.id
        `),
        ).toEqual([{ employee_id: active, code: 'EMPLOYEE' }])
      }
    }
  })

  it('修改必需标记不能绕过角色与权限的联合主键', async () => {
    await migration.up(runner)
    await expect(
      runner.query(`
      INSERT INTO role_permissions (role_id, permission_id, is_required)
      SELECT role_id, permission_id, NOT is_required FROM role_permissions LIMIT 1
    `),
    ).rejects.toMatchObject({ driverError: { code: '23505', constraint: 'pk_role_permissions' } })
  })

  it('禁止给不存在的员工分配角色', async () => {
    await migration.up(runner)
    await expect(
      runner.query(`
      INSERT INTO employee_roles (employee_id, role_id)
      SELECT uuidv7(), id FROM roles WHERE code = 'EMPLOYEE'
    `),
    ).rejects.toMatchObject({
      driverError: { code: '23503', constraint: 'fk_employee_roles_employee' },
    })
  })
})
