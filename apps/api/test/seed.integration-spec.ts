import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { join } from 'node:path'
import { DataSource, type DataSourceOptions } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { initAdmin } from '@/database/init-admin.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { AddEmployeeInitialPasswordStatus1797498204967 } from '@/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.js'
import { CreateRbacTables1797692419263 } from '@/database/migrations/1797692419263-CreateRbacTables.js'
import { AddDepartmentManagerAndPermissions1797948623377 } from '@/database/migrations/1797948623377-AddDepartmentManagerAndPermissions.js'
import { demoAdminUid, demoDepartments, demoEmployees } from '@/database/seed-data.js'
import { seedDemoData } from '@/database/seed-demo-data.js'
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
  const firstAdmin = demoEmployees[demoAdminUid]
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
      await new AddDepartmentManagerAndPermissions1797948623377().up(runner)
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

  // CLI（Command Line Interface，命令行入口）独立运行，只能看到当前测试的临时表。
  function runAdminCli(args: string[], databaseUrl = process.env.TEST_DATABASE_URL) {
    const entry = join(import.meta.dirname, '../dist/database/init-admin-cli.js')
    const result = spawnSync(process.execPath, [entry, ...args], {
      env: {
        ...process.env,
        NODE_ENV: 'test',
        TEST_DATABASE_URL: databaseUrl,
        PGOPTIONS: `-c search_path=${schema} -c lock_timeout=2000`,
      },
      encoding: 'utf8',
      timeout: 4000,
    })
    if (result.error) throw result.error
    return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() }
  }

  it('独立脚本先校验参数，再检查数据库配置，错误不回显原始输入', () => {
    const invalid = runAdminCli(['--uid', 'first', '--uid', 'second'], '')
    expect(invalid).toEqual({ status: 1, stdout: '', stderr: expect.stringContaining('--uid') })
    expect(invalid.stderr).not.toMatch(/first|second/)
    const missing = runAdminCli(['--uid', 'first'], '')
    expect(missing).toEqual({ status: 1, stdout: '', stderr: expect.stringContaining('数据库') })
    expect(missing.stderr).not.toMatch(/first|\n/)
  })

  it('独立脚本只给指定员工追加管理员，换人重跑正常跳过，不导入演示数据', async () => {
    const first = { ...demoEmployees.alice, uid: randomUUIDv7() }
    const second = { ...demoEmployees.bob, uid: randomUUIDv7() }
    await prepareEmployees([first, second])
    const employee = await roleId('EMPLOYEE')
    const admin = await roleId('ADMIN')
    await fixture.manager.insert(EmployeeRoleEntity, { employeeId: first.id, roleId: employee })
    const before = await fixture.manager.find(EmployeeEntity, { order: { id: 'ASC' } })

    expect(runAdminCli(['--uid', first.uid])).toEqual({
      status: 0,
      stdout: '首位管理员初始化成功',
      stderr: '',
    })
    expect(runAdminCli(['--uid', second.uid])).toEqual({
      status: 0,
      stdout: '已有可用管理员，跳过授权',
      stderr: '',
    })
    expect(await fixture.manager.find(EmployeeEntity, { order: { id: 'ASC' } })).toEqual(before)
    const roles = await assignments()
    expect(roles).toHaveLength(2)
    expect(roles).toContainEqual({ employeeId: first.id, roleId: employee })
    expect(roles).toContainEqual({ employeeId: first.id, roleId: admin })
  })

  it('独立脚本遇到停用员工时失败退出，保留员工状态且不另选账号', async () => {
    const disabled = { ...demoEmployees.alice, uid: randomUUIDv7(), enabled: false }
    await prepareEmployees([disabled, demoEmployees.bob])
    const result = runAdminCli(['--uid', disabled.uid])
    expect(result).toEqual({ status: 1, stdout: '', stderr: expect.stringContaining('停用') })
    expect(result.stderr).not.toContain(disabled.uid)
    expect(
      await fixture.manager.existsBy(EmployeeEntity, { id: disabled.id, enabled: false }),
    ).toBe(true)
    expect(await assignments()).toEqual([])
  })

  it('独立脚本提交失败时回滚，只报告数据库错误码', async () => {
    const first = { ...demoEmployees.alice, uid: randomUUIDv7() }
    await prepareEmployees([first])
    // 延迟外键检查，让授权写入成功、提交失败，验证脚本不会提前报告成功。
    await fixture.query(`
      ALTER TABLE employee_roles ADD CONSTRAINT fail_on_commit
      FOREIGN KEY (employee_id) REFERENCES departments(id) DEFERRABLE INITIALLY DEFERRED
    `)
    expect(runAdminCli(['--uid', first.uid])).toEqual({
      status: 1,
      stdout: '',
      stderr: '首位管理员初始化失败，数据库错误码 23503',
    })
    expect(await assignments()).toEqual([])
  })

  it('员工身份冲突时撤销本次补齐的部门，保留原有部门和员工', async () => {
    const original = { id: demoDepartments.engineering.id, name: '已改名的研发部', managerId: null }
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

  it('两个 Seed 同时运行只初始化 50 名员工和 51 条分配，重跑结果不变', async () => {
    const results = await Promise.all([
      seedDemoData(fixture, password()),
      seedDemoData(fixture, password()),
    ])
    expect(results.filter((result) => result.adminGranted)).toHaveLength(1)
    expect(await fixture.manager.count(EmployeeEntity)).toBe(50)
    const employee = await roleId('EMPLOYEE')
    const admin = await roleId('ADMIN')
    const before = await assignments()
    expect(before).toHaveLength(51)
    expect(before.filter((row) => row.roleId === employee)).toHaveLength(50)
    expect(before).toContainEqual({ employeeId: firstAdmin.id, roleId: admin })
    await expect(seedDemoData(fixture, password())).resolves.toMatchObject({ adminGranted: false })
    expect(await assignments()).toEqual(before)
  }, 30000)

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

  it('交接后重跑不恢复原管理员的权限，停用员工也不补角色', async () => {
    await prepareEmployees()
    await seedDemoData(fixture, password())
    const admin = await roleId('ADMIN')
    const successor = {
      ...demoEmployees.bob,
      id: randomUUIDv7(),
      uid: randomUUIDv7(),
      passwordHash: password(),
    }
    await fixture.manager.insert(EmployeeEntity, successor)
    await fixture.manager.insert(EmployeeRoleEntity, { employeeId: successor.id, roleId: admin })
    await fixture.manager.delete(EmployeeRoleEntity, { employeeId: firstAdmin.id, roleId: admin })
    const afterHandover = await assignments()
    await seedDemoData(fixture, password())
    expect(await assignments()).toEqual(afterHandover)

    await fixture.manager.update(EmployeeEntity, firstAdmin.id, { enabled: false })
    await fixture.manager.delete(EmployeeRoleEntity, { employeeId: firstAdmin.id })
    const afterDisable = await assignments()
    await seedDemoData(fixture, password())
    expect(await assignments()).toEqual(afterDisable)
    expect(
      await fixture.manager.existsBy(EmployeeEntity, { id: firstAdmin.id, enabled: false }),
    ).toBe(true)
  })

  it('基础角色停用时报错，不尝试授予管理员', async () => {
    await prepareEmployees()
    await fixture.manager.update(RoleEntity, { code: 'EMPLOYEE' }, { enabled: false })
    await expect(seedDemoData(fixture, password())).rejects.toThrow('EMPLOYEE')
    expect(await assignments()).toEqual([])
  })

  it('分配角色权限停用时，撤销本次新增的部门、员工和基础角色', async () => {
    const department = demoDepartments.administration.id
    await prepareEmployees(
      Object.values(demoEmployees).filter((employee) => employee.departmentId !== department),
    )
    await fixture.manager.delete(DepartmentEntity, department)
    await fixture.manager.update(PermissionEntity, { code: 'role:assign' }, { enabled: false })
    const before = await fixture.manager.find(EmployeeEntity, { order: { id: 'ASC' } })
    await expect(seedDemoData(fixture, password())).rejects.toThrow('role:assign')
    expect(await fixture.manager.find(EmployeeEntity, { order: { id: 'ASC' } })).toEqual(before)
    expect(await fixture.manager.existsBy(DepartmentEntity, { id: department })).toBe(false)
    expect(await assignments()).toEqual([])
  })

  it('管理员角色停用或缺少必需授权时拒绝初始化', async () => {
    await prepareEmployees([firstAdmin])
    const admin = await roleId('ADMIN')
    const grant = () => fixture.transaction((manager) => initAdmin(manager, firstAdmin.uid))
    await fixture.manager.update(RoleEntity, admin, { enabled: false })
    await expect(grant()).rejects.toThrow('ADMIN')
    await fixture.manager.update(RoleEntity, admin, { enabled: true })
    await fixture.manager.update(RolePermissionEntity, { roleId: admin }, { isRequired: false })
    await expect(grant()).rejects.toThrow('role:assign')
    expect(await assignments()).toEqual([])
  })

  it('首位管理员必须明确指定且存在、启用，不自动改授其他人', async () => {
    await prepareEmployees([{ ...firstAdmin, enabled: false }, demoEmployees.alice])
    for (const uid of ['', randomUUIDv7(), firstAdmin.uid]) {
      await expect(fixture.transaction((manager) => initAdmin(manager, uid))).rejects.toThrow(
        '首位管理员',
      )
    }
    expect(await assignments()).toEqual([])
  })

  it('停用员工残留的 ADMIN 关联不算可用管理员', async () => {
    const disabled = { ...demoEmployees.bob, enabled: false }
    await prepareEmployees([firstAdmin, disabled])
    const admin = await roleId('ADMIN')
    await fixture.manager.insert(EmployeeRoleEntity, { employeeId: disabled.id, roleId: admin })

    await expect(
      fixture.transaction((manager) => initAdmin(manager, firstAdmin.uid)),
    ).resolves.toBe(true)
    expect(
      await fixture.manager.existsBy(EmployeeRoleEntity, {
        employeeId: firstAdmin.id,
        roleId: admin,
      }),
    ).toBe(true)
    expect(
      await fixture.manager.existsBy(EmployeeEntity, { id: disabled.id, enabled: false }),
    ).toBe(true)
  })

  it('并发指定不同账号时，第二个事务等待第一个提交后跳过授权', async () => {
    await prepareEmployees([demoEmployees.alice, demoEmployees.bob])
    let second: Promise<boolean> | undefined
    try {
      await fixture.transaction(async (manager) => {
        expect(await initAdmin(manager, demoEmployees.alice.uid)).toBe(true)
        const [holder] = await manager.query<{ pid: number }[]>('SELECT pg_backend_pid() AS pid')
        second = fixture.transaction((other) => initAdmin(other, demoEmployees.bob.uid))
        // 确认两个事务真的重叠，避免顺序执行也能通过。
        await vi.waitFor(
          async () => {
            const waiting = await fixture.query(
              'SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))',
              [holder.pid],
            )
            expect(waiting).toHaveLength(1)
          },
          { timeout: 2500, interval: 15 },
        )
      })
    } finally {
      if (second) await Promise.allSettled([second])
    }
    expect(await second).toBe(false)
    expect(await assignments()).toEqual([
      { employeeId: demoEmployees.alice.id, roleId: await roleId('ADMIN') },
    ])
  })
})
