import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { Test, type TestingModule } from '@nestjs/testing'
import { DataSource, type QueryRunner, type Repository } from 'typeorm'
import { verifyPassword } from '@/common/security/password-hash.js'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { CreateExpenseTypes1793351626145 } from '@/database/migrations/1793351626145-CreateExpenseTypes.js'
import { NameExpenseTypesPrimaryKey1793353278841 } from '@/database/migrations/1793353278841-NameExpenseTypesPrimaryKey.js'
import { CreateExpenseReports1795613331721 } from '@/database/migrations/1795613331721-CreateExpenseReports.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { AddEmployeeInitialPasswordStatus1797498204967 } from '@/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.js'
import { CreateRbacTables1797692419263 } from '@/database/migrations/1797692419263-CreateRbacTables.js'
import { AddDepartmentManagerAndPermissions1797948623377 } from '@/database/migrations/1797948623377-AddDepartmentManagerAndPermissions.js'
import { demoDepartments, demoEmployees } from '@/database/seed-data.js'
import { seedDepartments } from '@/database/seed-departments.js'
import { seedEmployees } from '@/database/seed-employees.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { DepartmentsService } from '@/modules/organization/departments.service.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { insertLegacyDepartment } from './support/legacy-department.js'

describe('员工与部门（PostgreSQL）', () => {
  let moduleRef: TestingModule | undefined
  let db: DataSource
  let runner: QueryRunner

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    readTestDatabaseConnection(process.env)
    // 直接使用应用的数据源。测试自行列出实体会掩盖 Nest 启动时漏注册实体的问题。
    const { AppModule } = await import('@/app.module.js')
    moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    db = moduleRef.get(DataSource)
    expect(db.hasMetadata(DepartmentEntity)).toBe(true)
    expect(db.hasMetadata(EmployeeEntity)).toBe(true)
  })

  beforeEach(async () => {
    runner = db.createQueryRunner()
    await runner.startTransaction()
  })

  afterEach(async () => {
    try {
      if (runner.isTransactionActive) await runner.rollbackTransaction()
    } finally {
      await runner.release()
    }
  })

  afterAll(async () => {
    await moduleRef?.close()
  })

  async function useIsolatedSchema() {
    const schema = `w03_${randomUUIDv7().replaceAll('-', '')}`
    await runner.query(`CREATE SCHEMA "${schema}"`)
    await runner.query(`SET LOCAL search_path TO "${schema}"`)
    expect(await runner.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
  }

  async function createDepartment() {
    const id = randomUUIDv7()
    await runner.manager.insert(DepartmentEntity, { id, name: `测试部-${id}` })
    return id
  }

  function employee(departmentId: string) {
    return {
      id: randomUUIDv7(),
      uid: randomUUIDv7(),
      passwordHash: 'test-hash',
      userName: '员工甲',
      departmentId,
    }
  }

  describe('初始化演示部门', () => {
    beforeEach(async () => {
      // 只在本次事务内用临时表遮蔽同名表，复用实际迁移的列和主键约束。
      await runner.query(
        'CREATE TEMP TABLE departments (LIKE public.departments INCLUDING ALL) ON COMMIT DROP',
      )
    })

    it('空表一次写入四个部门，重复运行后 ID 和名称均不变', async () => {
      const repository = runner.manager.getRepository(DepartmentEntity)
      await seedDepartments(repository)
      const first = await repository.find({ order: { id: 'ASC' } })
      expect(first.map(({ name }) => name)).toEqual(['研发部', '市场部', '财务部', '行政部'])

      await seedDepartments(repository)
      expect(await repository.find({ order: { id: 'ASC' } })).toEqual(first)
    })

    it('只补齐缺少的部门，保留已改名的研发部和其他部门', async () => {
      const repository = runner.manager.getRepository(DepartmentEntity)
      const renamed = { id: demoDepartments.engineering.id, name: '研发中心', managerId: null }
      const other = { id: randomUUIDv7(), name: '测试部', managerId: null }
      await repository.insert([renamed, other])

      await seedDepartments(repository)
      const saved = await repository.find()
      expect(saved).toHaveLength(5)
      expect(saved).toEqual(expect.arrayContaining([renamed, other]))
      expect(saved.map(({ name }) => name)).toEqual(
        expect.arrayContaining(['市场部', '财务部', '行政部']),
      )
    })
  })

  it('首次改密列升级、回滚和再次升级均保留原有 50 人的密码哈希', async () => {
    await useIsolatedSchema()
    await new CreateDepartmentsAndEmployees1797058223246().up(runner)
    const departmentId = randomUUIDv7()
    await insertLegacyDepartment(runner.manager, departmentId)
    // 旧表没有改密列。为每个员工生成不同的占位哈希，按原始 ID 核对。
    await runner.query(
      `INSERT INTO employees (id, uid, password_hash, user_name, department_id)
       SELECT gen_random_uuid(), 'test-' || n, 'hash-' || n, '测试员工' || n, $1
       FROM generate_series(1, 50) AS n`,
      [departmentId],
    )
    await runner.query(
      'CREATE TEMP TABLE previous_employees ON COMMIT DROP AS SELECT id, password_hash FROM employees',
    )

    const migration = new AddEmployeeInitialPasswordStatus1797498204967()
    for (const step of ['up', 'down', 'up'] as const) {
      await migration[step](runner)
      const columns = await runner.query(`
        SELECT data_type, is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'employees'
          AND column_name = 'has_changed_initial_password'
      `)
      expect(columns).toEqual(
        step === 'up' ? [{ data_type: 'boolean', is_nullable: 'NO', column_default: 'false' }] : [],
      )
      const employees = await runner.query(`
        SELECT count(*)::int AS total, count(*) FILTER (
          WHERE e.password_hash = p.password_hash
        )::int AS unchanged
        FROM employees e FULL JOIN previous_employees p USING (id)
      `)
      expect(employees).toEqual([{ total: 50, unchanged: 50 }])
      if (step === 'up') {
        expect(
          await runner.manager.countBy(EmployeeEntity, { hasChangedInitialPassword: false }),
        ).toBe(50)
      }
    }
  })

  async function createOrganizationTables() {
    await useIsolatedSchema()
    await new CreateDepartmentsAndEmployees1797058223246().up(runner)
    await new AddEmployeeInitialPasswordStatus1797498204967().up(runner)
    await new CreateRbacTables1797692419263().up(runner)
    await new AddDepartmentManagerAndPermissions1797948623377().up(runner)
  }

  describe('部门列表', () => {
    let service: DepartmentsService

    beforeEach(async () => {
      await createOrganizationTables()
      service = new DepartmentsService(runner.manager.getRepository(DepartmentEntity))
    })

    it('没有部门时返回空数组', async () => {
      await expect(service.findAll()).resolves.toStrictEqual([])
    })

    it('按名称排列，保留空缺主管的部门，只返回指定主管的 ID 和姓名', async () => {
      const vacant = { id: randomUUIDv7(), name: 'B 部门' }
      const staffed = { id: randomUUIDv7(), name: 'A 部门' }
      await runner.manager.insert(DepartmentEntity, [vacant, staffed])
      const manager = { ...employee(staffed.id), userName: '员工乙' }
      await runner.manager.insert(EmployeeEntity, [employee(staffed.id), manager])
      await runner.manager.update(DepartmentEntity, staffed.id, { managerId: manager.id })

      await expect(service.findAll()).resolves.toStrictEqual([
        { ...staffed, managerId: manager.id, managerName: manager.userName },
        { ...vacant, managerId: null, managerName: null },
      ])
    })
  })

  // 逐一生成并验证整批员工的 Argon2 哈希，为较慢的测试机留出时间。
  describe('初始化演示员工', { timeout: 30_000 }, () => {
    let repository: Repository<EmployeeEntity>
    const { alice: first, bob: second } = demoEmployees

    beforeEach(async () => {
      await createOrganizationTables()
      await seedDepartments(runner.manager.getRepository(DepartmentEntity))
      repository = runner.manager.getRepository(EmployeeEntity)
    })

    function readEmployeesWithHashes() {
      return repository.find({
        select: {
          id: true,
          uid: true,
          userName: true,
          departmentId: true,
          enabled: true,
          hasChangedInitialPassword: true,
          passwordHash: true,
        },
      })
    }

    it('每位新员工的资料都正确，并能用本次输入的密码验证各自的哈希', async () => {
      const password = randomBytes(24).toString('base64url')
      await seedEmployees(repository, password)
      const saved = await readEmployeesWithHashes()
      expect(saved).toHaveLength(Object.keys(demoEmployees).length)
      expect(new Set(saved.map(({ passwordHash }) => passwordHash)).size).toBe(saved.length)
      const byId = new Map(saved.map((row) => [row.id, row]))
      for (const { id, uid, userName, departmentId, enabled } of Object.values(demoEmployees)) {
        const row = byId.get(id)
        if (!row) throw new Error('缺少预期的演示员工')
        expect(row.uid).toBe(uid)
        expect(row.userName).toBe(userName)
        expect(row.departmentId).toBe(departmentId)
        expect(row.enabled).toBe(enabled)
        expect(row.hasChangedInitialPassword).toBe(false)
        expect(await verifyPassword(row.passwordHash, password)).toBe(true)
      }
    })

    it('50 人全部匹配时重跑，保留姓名、启用状态、密码哈希和改密状态', async () => {
      const existing = Object.values(demoEmployees).map(({ id, uid, departmentId }) => ({
        ...employee(departmentId),
        id,
        uid,
        passwordHash: `test-hash-${id}`,
        enabled: false,
        hasChangedInitialPassword: id === first.id,
      }))
      await repository.insert(existing)

      await seedEmployees(repository, randomBytes(24).toString('base64url'))

      const saved = await readEmployeesWithHashes()
      expect(saved).toHaveLength(50)
      const byId = new Map(saved.map((row) => [row.id, row]))
      for (const { passwordHash, ...original } of existing) {
        const row = byId.get(original.id)
        expect(row?.passwordHash === passwordHash).toBe(true)
        expect(row).toMatchObject(original)
      }
    })

    it('从两人补齐到 50 人，保留已有密码和改密状态，新增员工均待改密', async () => {
      const existing = [
        {
          ...first,
          userName: '改名后的员工',
          departmentId: demoDepartments.administration.id,
          enabled: false,
          passwordHash: 'original-hash-a',
        },
        { ...second, hasChangedInitialPassword: true, passwordHash: 'original-hash-b' },
      ]
      await repository.insert(existing)

      // 首尾空格属于本次输入，初始化不能擅自清理。
      const password = ` ${randomBytes(24).toString('base64url')} `
      await seedEmployees(repository, password)
      const saved = await readEmployeesWithHashes()
      expect(saved).toHaveLength(50)
      for (const { passwordHash, ...original } of existing) {
        const row = saved.find(({ id }) => id === original.id)
        expect(row?.passwordHash === passwordHash).toBe(true)
        expect(row).toMatchObject(original)
      }

      const added = saved.filter(({ id }) => id !== first.id && id !== second.id)
      expect(added).toHaveLength(48)
      for (const { passwordHash, hasChangedInitialPassword } of added) {
        expect(hasChangedInitialPassword).toBe(false)
        expect(await verifyPassword(passwordHash, password)).toBe(true)
      }
      expect(await verifyPassword(added[0].passwordHash, password.trim())).toBe(false)
    })

    async function expectIdentityConflict() {
      const readIdentities = () =>
        repository.find({ select: { id: true, uid: true }, order: { id: 'ASC' } })
      const before = await readIdentities()
      // 必须在写入前识别身份冲突，不能靠数据库的非空或唯一约束报错来通过测试。
      await expect(
        runner.manager.transaction((manager) =>
          seedEmployees(
            manager.getRepository(EmployeeEntity),
            randomBytes(24).toString('base64url'),
          ),
        ),
      ).rejects.toThrow(/演示员工身份冲突/)
      expect(await readIdentities()).toEqual(before)
    }

    it.each(['id', 'uid'] as const)('仅 %s 相同时报告冲突，本批写入回滚', async (key) => {
      await repository.insert({
        ...employee(demoDepartments.administration.id),
        [key]: second[key],
      })
      await expectIdentityConflict()
    })

    it('两个 ID 和两个登录账号都存在，但互换了账号时仍报告冲突', async () => {
      await repository.insert([
        { ...employee(first.departmentId), id: first.id, uid: second.uid },
        { ...employee(second.departmentId), id: second.id, uid: first.uid },
      ])
      await expectIdentityConflict()
    })
  })

  it('员工可用共享的部门 ID 关联已改名的演示部门', async () => {
    const departments = runner.manager.getRepository(DepartmentEntity)
    await seedDepartments(departments)
    const departmentId = demoDepartments.finance.id
    await departments.update(departmentId, { name: '财务中心' })
    await seedDepartments(departments)

    const row = employee(departmentId)
    await runner.manager.insert(EmployeeEntity, row)
    const saved = await runner.manager.findOneOrFail(EmployeeEntity, {
      where: { id: row.id },
      relations: { department: true },
    })
    expect(saved.department).toMatchObject({ id: departmentId, name: '财务中心' })
  })

  it('默认启用且待改密，能读取所属部门，普通查询不返回密码哈希', async () => {
    const row = employee(await createDepartment())
    await runner.manager.insert(EmployeeEntity, row)
    const saved = await runner.manager.findOneOrFail(EmployeeEntity, {
      where: { uid: row.uid },
      relations: { department: true },
    })
    expect(saved).toMatchObject({
      id: row.id,
      enabled: true,
      hasChangedInitialPassword: false,
      department: { id: row.departmentId },
    })
    expect(saved.passwordHash).toBeUndefined()
  })

  it('跨部门也不能复用已停用员工的登录账号', async () => {
    const row = employee(await createDepartment())
    await runner.manager.insert(EmployeeEntity, { ...row, enabled: false })
    const other = employee(await createDepartment())
    await expect(
      runner.manager.insert(EmployeeEntity, { ...other, uid: row.uid }),
    ).rejects.toMatchObject({
      driverError: { code: '23505', constraint: 'uq_employees_uid' },
    })
  })

  it.each(['uid', 'department_id', 'has_changed_initial_password'])(
    '员工的 %s 不能为空',
    async (column) => {
      const row = employee(await createDepartment())
      await runner.manager.insert(EmployeeEntity, row)
      await expect(
        runner.query(`UPDATE employees SET "${column}" = NULL WHERE id = $1`, [row.id]),
      ).rejects.toMatchObject({ driverError: { code: '23502', column } })
    },
  )

  it('不能给员工分配不存在的部门', async () => {
    await expect(
      runner.manager.insert(EmployeeEntity, employee(randomUUIDv7())),
    ).rejects.toMatchObject({
      driverError: { code: '23503', constraint: 'fk_employees_department' },
    })
  })

  it('仍有员工的部门不能删除', async () => {
    const departmentId = await createDepartment()
    await runner.manager.insert(EmployeeEntity, employee(departmentId))
    await expect(
      runner.manager.delete(DepartmentEntity, { id: departmentId }),
    ).rejects.toMatchObject({
      driverError: { code: '23001', constraint: 'fk_employees_department' },
    })
  })

  it('部门主键更新后员工仍关联同一个部门', async () => {
    const row = employee(await createDepartment())
    await runner.manager.insert(EmployeeEntity, row)
    const newId = randomUUIDv7()
    await runner.manager.update(DepartmentEntity, { id: row.departmentId }, { id: newId })
    const saved = await runner.manager.findOneByOrFail(EmployeeEntity, { id: row.id })
    expect(saved.departmentId).toBe(newId)
  })

  it('从 W02 升级、回滚和再次升级均保留旧草稿的申请人及明细', async () => {
    // 仅在事务内的独立 schema 重放迁移，防止 down() 操作测试库已有的表。
    await useIsolatedSchema()
    await new CreateExpenseTypes1793351626145().up(runner)
    await new NameExpenseTypesPrimaryKey1793353278841().up(runner)
    await new CreateExpenseReports1795613331721().up(runner)

    const applicantId = '019aaf98-f000-7000-8000-000000000001'
    const reportId = randomUUIDv7()
    const itemId = randomUUIDv7()
    const typeId = randomUUIDv7()
    await runner.query("INSERT INTO expense_types (id, name) VALUES ($1, '交通')", [typeId])
    await runner.query(
      "INSERT INTO expense_reports (id, applicant_id, reason, total_cents) VALUES ($1, $2, '出差', 100)",
      [reportId, applicantId],
    )
    await runner.query(
      `INSERT INTO expense_report_items (id, report_id, expense_type_id, amount_cents, incurred_on, position)
       VALUES ($1, $2, $3, 100, CURRENT_DATE, 1)`,
      [itemId, reportId, typeId],
    )

    const migration = new CreateDepartmentsAndEmployees1797058223246()
    for (const step of ['up', 'down', 'up'] as const) {
      await migration[step](runner)
      const tables = await runner.query(`
        SELECT to_regclass('employees') IS NOT NULL AS employees,
               to_regclass('departments') IS NOT NULL AS departments
      `)
      expect(tables).toEqual([{ employees: step === 'up', departments: step === 'up' }])
      const drafts = await runner.query(`
        SELECT r.id, r.applicant_id, i.id AS item_id, i.amount_cents
        FROM expense_reports r JOIN expense_report_items i ON i.report_id = r.id
        WHERE r.status = 'draft'
      `)
      expect(drafts).toEqual([
        { id: reportId, applicant_id: applicantId, item_id: itemId, amount_cents: 100 },
      ])
    }
  })
})
