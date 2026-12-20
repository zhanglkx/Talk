import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { DataSource, type DataSourceOptions } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { AddEmployeeInitialPasswordStatus1797498204967 } from '@/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.js'
import { CreateRbacTables1797692419263 } from '@/database/migrations/1797692419263-CreateRbacTables.js'
import { demoDepartments, demoEmployees } from '@/database/seed-data.js'
import { seedDepartments } from '@/database/seed-departments.js'
import { seedEmployeeRoles } from '@/database/seed-employee-roles.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { EmployeeRoleEntity } from '@/modules/rbac/employee-role.entity.js'
import { PermissionEntity } from '@/modules/rbac/permission.entity.js'
import { RolePermissionEntity } from '@/modules/rbac/role-permission.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'

describe('演示数据与首位管理员初始化（PostgreSQL）', () => {
  // 脚本自行管理事务，另一个连接负责准备和检查数据，避免测试替脚本回滚。
  const schema = `w04_seed_${randomUUIDv7().replaceAll('-', '')}`
  const options = {
    type: 'postgres',
    ...readTestDatabaseConnection(process.env),
    entities: [
      DepartmentEntity,
      EmployeeEntity,
      RoleEntity,
      PermissionEntity,
      EmployeeRoleEntity,
      RolePermissionEntity,
    ],
    synchronize: false,
    schema,
    extra: { options: `-c search_path=${schema} -c lock_timeout=15000` },
  } satisfies DataSourceOptions
  const fixture = new DataSource(options)
  const script = new DataSource(options)
  const password = () => randomBytes(24).toString('base64url')
  let created = false

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    await fixture.initialize()
  })

  beforeEach(async () => {
    const runner = fixture.createQueryRunner()
    try {
      await runner.createSchema(schema)
      created = true
      expect(await runner.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
      await new CreateDepartmentsAndEmployees1797058223246().up(runner)
      await new AddEmployeeInitialPasswordStatus1797498204967().up(runner)
      await new CreateRbacTables1797692419263().up(runner)
    } finally {
      await runner.release()
    }
  })

  afterEach(async () => {
    if (script.isInitialized) await script.destroy()
    if (created) await fixture.query(`DROP SCHEMA "${schema}" CASCADE`)
    created = false
  })

  afterAll(async () => {
    if (fixture.isInitialized) await fixture.destroy()
  })

  async function prepareEmployees(employees = Object.values(demoEmployees)) {
    await seedDepartments(fixture.getRepository(DepartmentEntity))
    await fixture.manager.insert(
      EmployeeEntity,
      employees.map((employee) => ({
        ...employee,
        passwordHash: password(),
      })),
    )
  }

  async function roleId(code: string) {
    return (await fixture.manager.findOneByOrFail(RoleEntity, { code })).id
  }

  const assignments = () =>
    fixture.getRepository(EmployeeRoleEntity).find({
      order: { employeeId: 'ASC', roleId: 'ASC' },
    })

  it('员工身份冲突时撤销本次补齐的部门，保留原有部门和员工', async () => {
    const original = { id: demoDepartments.engineering.id, name: '已改名的研发部' }
    await fixture.manager.insert(DepartmentEntity, original)
    await fixture.manager.insert(EmployeeEntity, {
      id: randomUUIDv7(),
      uid: demoEmployees.bob.uid,
      userName: '原有员工',
      departmentId: original.id,
      passwordHash: randomBytes(32).toString('hex'),
    })
    const before = await fixture.manager.find(EmployeeEntity)

    // 只替换终端输入和连接目标，执行真实的命令行入口。
    const exitCode = process.exitCode
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.doMock('@/database/data-source.js', () => ({ default: script }))
    vi.doMock('@/database/read-seed-password.js', () => ({
      readSeedPassword: async () => randomBytes(24).toString('base64url'),
    }))
    try {
      await import('@/database/seed.js')
      expect(process.exitCode).toBe(1)
      expect(error).toHaveBeenCalledWith(expect.stringContaining('演示员工身份冲突'))
      expect(await fixture.manager.find(EmployeeEntity)).toEqual(before)
      expect(await fixture.manager.find(DepartmentEntity)).toEqual([original])
    } finally {
      process.exitCode = exitCode
      error.mockRestore()
      vi.doUnmock('@/database/read-seed-password.js')
      vi.doUnmock('@/database/data-source.js')
    }
  })

  it('已有 40 条基础角色时只补 10 条，保留财务角色，名单外的员工不受影响', async () => {
    await prepareEmployees()
    const employee = await roleId('EMPLOYEE')
    const finance = await roleId('FINANCE')
    const outsider = {
      ...demoEmployees.alice,
      id: randomUUIDv7(),
      uid: randomUUIDv7(),
      passwordHash: password(),
    }
    await fixture.manager.insert(EmployeeEntity, outsider)
    await fixture.manager.insert(EmployeeRoleEntity, [
      ...Object.values(demoEmployees)
        .slice(0, 40)
        .map(({ id }) => ({ employeeId: id, roleId: employee })),
      { employeeId: demoEmployees.bob.id, roleId: finance },
    ])
    await fixture.transaction(seedEmployeeRoles)
    const rows = await assignments()
    expect(rows).toHaveLength(51)
    expect(rows.filter((row) => row.roleId === employee)).toHaveLength(50)
    expect(rows).toContainEqual({ employeeId: demoEmployees.bob.id, roleId: finance })
    expect(rows.some((row) => row.employeeId === outsider.id)).toBe(false)
  })
})
