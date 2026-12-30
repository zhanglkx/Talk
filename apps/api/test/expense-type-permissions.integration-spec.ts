import { randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getDataSourceToken } from '@nestjs/typeorm'
import type request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { configureApp } from '@/configure-app.js'
import { CreateExpenseTypes1793351626145 } from '@/database/migrations/1793351626145-CreateExpenseTypes.js'
import { NameExpenseTypesPrimaryKey1793353278841 } from '@/database/migrations/1793353278841-NameExpenseTypesPrimaryKey.js'
import { CreateExpenseReports1795613331721 } from '@/database/migrations/1795613331721-CreateExpenseReports.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { CreateAuthSessionsAndRefreshTokens1797391945077 } from '@/database/migrations/1797391945077-CreateAuthSessionsAndRefreshTokens.js'
import { AddEmployeeInitialPasswordStatus1797498204967 } from '@/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.js'
import { CreateRbacTables1797692419263 } from '@/database/migrations/1797692419263-CreateRbacTables.js'
import { AddDepartmentManagerAndPermissions1797948623377 } from '@/database/migrations/1797948623377-AddDepartmentManagerAndPermissions.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { EmployeeRoleEntity } from '@/modules/rbac/employee-role.entity.js'
import { PermissionEntity } from '@/modules/rbac/permission.entity.js'
import { RolePermissionEntity } from '@/modules/rbac/role-permission.entity.js'
import { RoleEntity } from '@/modules/rbac/role.entity.js'
import { draftApplicants } from './support/applicants.js'

describe('报销类型接口权限与草稿归属（PostgreSQL）', () => {
  const types = '/api/v1/expense-types'
  const reports = '/api/v1/expense-reports'
  const schema = `type_permissions_${randomUUIDv7().replaceAll('-', '')}`
  const db = new DataSource({
    type: 'postgres',
    ...readTestDatabaseConnection(process.env),
    schema,
    extra: { options: `-c search_path=${schema}` },
    synchronize: false,
    entities: [
      DepartmentEntity,
      EmployeeEntity,
      AuthSessionEntity,
      RefreshTokenEntity,
      ExpenseTypeEntity,
      ExpenseReportEntity,
      ExpenseReportItemEntity,
      EmployeeRoleEntity,
      RoleEntity,
      RolePermissionEntity,
      PermissionEntity,
    ],
    migrations: [
      CreateExpenseTypes1793351626145,
      NameExpenseTypesPrimaryKey1793353278841,
      CreateExpenseReports1795613331721,
      CreateDepartmentsAndEmployees1797058223246,
      CreateAuthSessionsAndRefreshTokens1797391945077,
      AddEmployeeInitialPasswordStatus1797498204967,
      CreateRbacTables1797692419263,
      AddDepartmentManagerAndPermissions1797948623377,
    ],
  })
  const employee = randomUUIDv7()
  const finance = randomUUIDv7()
  const admin = randomUUIDv7()
  const secondAdmin = randomUUIDv7()
  const applicants = draftApplicants(employee, finance, admin, secondAdmin)
  const active = randomUUIDv7()
  const disabled = randomUUIDv7()
  const repository = db.getRepository(ExpenseTypeEntity)
  let created = false
  let app: INestApplication<App>
  let adminRoleId: string

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    await db.initialize()
    await db.query(`CREATE SCHEMA "${schema}"`)
    created = true
    expect(await db.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
    await db.runMigrations()
    await applicants.insert(db)
    const roles = db.getRepository(RoleEntity)
    const base = await roles.findOneByOrFail({ code: 'EMPLOYEE' })
    const additional = await roles.findOneByOrFail({ code: 'FINANCE' })
    adminRoleId = (await roles.findOneByOrFail({ code: 'ADMIN' })).id
    await db.manager.insert(EmployeeRoleEntity, [
      ...[employee, finance, admin, secondAdmin].map((employeeId) => ({
        employeeId,
        roleId: base.id,
      })),
      { employeeId: finance, roleId: additional.id },
      { employeeId: admin, roleId: adminRoleId },
      { employeeId: secondAdmin, roleId: adminRoleId },
    ])
    await repository.insert([
      { id: active, name: '交通', enabled: true },
      { id: disabled, name: '住宿', enabled: false },
    ])
    const { AppModule } = await import('@/app.module.js')
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getDataSourceToken())
      .useValue(db)
      .compile()
    app = fixture.createNestApplication({ logger: false })
    configureApp(app)
    await app.init()
  })

  afterAll(async () => {
    try {
      if (created) await db.query(`DROP SCHEMA "${schema}" CASCADE`)
    } finally {
      await app?.close()
      if (db.isInitialized) await db.destroy()
    }
  })

  function snapshot() {
    return repository.find({ order: { id: 'ASC' } })
  }

  async function expectDenied(operation: request.Test) {
    const before = await snapshot()
    const response = await operation
    expect(await snapshot()).toEqual(before)
    expect(response.status).toBe(403)
    expect(response.body).toStrictEqual({
      code: 40302,
      message: '没有操作权限',
      requestId: response.get('X-Request-Id'),
    })
  }

  describe.each([
    ['普通员工', employee],
    ['财务', finance],
  ])('%s', (_, id) => {
    it('能查询填单所需的报销类型', async () => {
      const response = await applicants.requestAs(app, id).get(types)
      expect([response.status, response.body.code]).toEqual([200, undefined])
      expect(response.body.data).toContainEqual(
        expect.objectContaining({ id: active, enabled: true }),
      )
    })

    it('新增、修改、停用和启用均返回 40302，类型数据不变', async () => {
      const client = applicants.requestAs(app, id)
      await expectDenied(client.post(types).send({ name: '无权新增' }))
      await expectDenied(client.post(`${types}/${active}/update`).send({ name: '无权修改' }))
      await expectDenied(client.post(`${types}/${active}/disable`))
      await expectDenied(client.post(`${types}/${disabled}/enable`))
    })

    it('能用有效类型保存本人草稿，管理员也不能查看或修改', async () => {
      const owner = applicants.requestAs(app, id)
      const other = applicants.requestAs(app, admin)
      const form = {
        reason: '出差车费',
        items: [
          {
            expenseTypeId: active,
            amountCents: 100,
            incurredOn: new Date().toISOString().slice(0, 10),
          },
        ],
      }
      const { body } = await owner.post(reports).send(form).expect(201)
      const url = `${reports}/${body.data.id}`
      const before = await owner.get(url).expect(200)
      await other.get(url).expect(404)
      await other
        .post(`${url}/update`)
        .send({ ...form, reason: '越权修改' })
        .expect(404)
      expect((await other.get(reports).expect(200)).body.data.total).toBe(0)
      expect((await owner.get(url).expect(200)).body.data).toEqual(before.body.data)
    })
  })

  it('管理员可查询并依次新增、修改、停用和启用，写入结果与数据库一致', async () => {
    const client = applicants.requestAs(app, admin)
    await client.get(types).expect(200)
    const { body } = await client.post(types).send({ name: '餐费' }).expect(201)
    const id: string = body.data.id
    const path = `${types}/${id}`
    await client.post(`${path}/update`).send({ name: '用餐' }).expect(200)
    await client.post(`${path}/disable`).expect(200)
    expect(await repository.findOneByOrFail({ id })).toMatchObject({ name: '用餐', enabled: false })
    await client.post(`${path}/enable`).expect(200)
    expect(await repository.findOneByOrFail({ id })).toMatchObject({ enabled: true })
  })

  it('撤销管理员角色后，原凭证仍可查报销类型，但不能新增类型或查询部门', async () => {
    const client = applicants.requestAs(app, secondAdmin)
    const departments = '/api/v1/departments'
    const { body } = await client.get(departments).expect(200)
    expect(body.data).toStrictEqual([
      { id: expect.any(String), name: expect.any(String), managerId: null, managerName: null },
    ])
    await client.post(types).send({ name: '培训' }).expect(201)
    const grant = { employeeId: secondAdmin, roleId: adminRoleId }
    await db.manager.delete(EmployeeRoleEntity, grant)
    try {
      await expectDenied(client.get(departments))
      await expectDenied(client.post(types).send({ name: '再次培训' }))
      await client.get(types).expect(200)
    } finally {
      // 后续并发改名需要两名有权限的管理员，避免撤权结果影响其他用例。
      await db.manager.insert(EmployeeRoleEntity, grant)
    }
  })

  describe('新增部门', () => {
    const path = '/api/v1/departments'
    const departments = db.getRepository(DepartmentEntity)
    const name = '技术部'

    afterEach(async () => {
      // 这个临时空间还用于验证撤权，新增的部门不能改变其他用例看到的列表。
      await departments.delete({ name })
    })

    it('普通员工不能新增部门，拒绝后没有写入', async () => {
      const response = await applicants
        .requestAs(app, employee)
        .post(path)
        .send({ name })
        .expect(403)
      expect(response.body.code).toBe(40302)
      expect(await departments.countBy({ name })).toBe(0)
    })

    it('管理员新增后能在数据库和列表查到同一部门，主管空缺', async () => {
      const client = applicants.requestAs(app, admin)
      const created = await client
        .post(path)
        .send({ name: ` ${name} ` })
        .expect(201)
      expect(created.body).toStrictEqual({
        data: { id: expect.any(String), name, managerId: null, managerName: null },
        requestId: created.get('X-Request-Id'),
      })
      // 只断言 201 会漏掉服务返回成功却没有写库的情况。
      expect(await departments.findBy({ name })).toEqual([
        { id: created.body.data.id, name, managerId: null },
      ])
      const { body } = await client.get(path).expect(200)
      expect(body.data).toContainEqual(created.body.data)
    })

    it('已有同名部门时返回 40902，原部门保持不变', async () => {
      const original = { id: randomUUIDv7(), name, managerId: null }
      await departments.insert(original)
      const response = await applicants.requestAs(app, admin).post(path).send({ name }).expect(409)
      expect(response.body).toStrictEqual({
        code: 40902,
        message: '部门名称已存在',
        requestId: response.get('X-Request-Id'),
      })
      expect(await departments.findBy({ name })).toEqual([original])
    })

    it('并发新增同名部门只成功一次，另一次返回 40902', async () => {
      const submit = () => applicants.requestAs(app, admin).post(path).send({ name })
      const responses = await Promise.all([submit(), submit()])
      const [created, conflict] = responses.sort((a, b) => a.status - b.status)
      expect([created.status, conflict.status, conflict.body.code]).toEqual([201, 409, 40902])
      expect(await departments.findBy({ name })).toEqual([
        { id: created.body.data.id, name, managerId: null },
      ])
    })
  })

  describe('修改部门名称', () => {
    const departments = db.getRepository(DepartmentEntity)
    const employees = db.getRepository(EmployeeEntity)
    const managerId = randomUUIDv7()
    const memberId = randomUUIDv7()
    const staff = draftApplicants(managerId, memberId)
    const other = { id: randomUUIDv7(), name: '市场部', managerId: null }
    let id: string

    beforeEach(async () => {
      // 单独准备有主管和普通员工的部门，避免改名影响其他权限用例的账号。
      await staff.insert(db)
      id = (await employees.findOneByOrFail({ id: managerId })).departmentId
      await departments.update(id, { name: '技术部', managerId })
      await departments.insert(other)
    })

    afterEach(async () => {
      await staff.remove(db)
      await departments.delete(other.id)
    })

    function rename(target: string, oldName: string, name: string, employeeId = admin) {
      return applicants
        .requestAs(app, employeeId)
        .post(`/api/v1/departments/${target}/update`)
        .send({ oldName, name })
    }

    it('普通员工不能改名，部门名称和主管保持不变', async () => {
      const response = await rename(id, '技术部', '技术研发部', employee).expect(403)
      expect(response.body.code).toBe(40302)
      expect(await departments.findOneByOrFail({ id })).toEqual({ id, name: '技术部', managerId })
    })

    it('只改指定部门的名称，保留原主管和员工归属', async () => {
      const response = await rename(id, '技术部', ' 技术研发部 ').expect(200)
      // 对照改名文档核实真实响应，避免只查数据库漏掉返回字段或名称空格问题。
      expect(response.body).toStrictEqual({
        data: { id, name: '技术研发部' },
        requestId: response.get('X-Request-Id'),
      })
      expect(await departments.findOneByOrFail({ id })).toEqual({
        id,
        name: '技术研发部',
        managerId,
      })
      expect(await departments.findOneByOrFail({ id: other.id })).toEqual(other)
      expect(await employees.countBy({ departmentId: id })).toBe(2)
    })

    it('保存原名返回 200，不把自身判为重名', async () => {
      await rename(id, '技术部', '技术部').expect(200)
      expect(await departments.findOneByOrFail({ id })).toEqual({ id, name: '技术部', managerId })
    })

    it('部门不存在时返回业务码 40403，不能把路径不存在当成通过', async () => {
      const response = await rename(randomUUIDv7(), '技术部', '技术研发部').expect(404)
      expect(response.body.code).toBe(40403)
    })

    it('与其他部门重名返回 40902，两个部门均不变', async () => {
      const response = await rename(id, '技术部', other.name).expect(409)
      expect(response.body.code).toBe(40902)
      expect(await departments.findOneByOrFail({ id })).toEqual({ id, name: '技术部', managerId })
      expect(await departments.findOneByOrFail({ id: other.id })).toEqual(other)
    })

    it('两名管理员按同一原名改同一部门，只有一人成功，另一人收到修改冲突', async () => {
      const responses = await Promise.all([
        rename(id, '技术部', '技术一部', admin),
        rename(id, '技术部', '技术二部', secondAdmin),
      ])
      const [changed, conflict] = responses.sort((a, b) => a.status - b.status)
      expect(changed.status).toBe(200)
      expect(await departments.findOneByOrFail({ id })).toEqual({
        id,
        name: changed.body.data.name,
        managerId,
      })
      // 部门仍存在，且新名称没有被占用，原名称过期应单独提示刷新。
      expect(conflict.status, conflict.body.message).toBe(409)
      expect(conflict.body).toStrictEqual({
        code: 40905,
        message: '部门名称已被修改，请刷新后重试',
        requestId: conflict.get('X-Request-Id'),
      })
    })

    it('两个部门并发改成同一名称时只有一个成功', async () => {
      const name = '运营部'
      const responses = await Promise.all([
        rename(id, '技术部', name),
        rename(other.id, other.name, name),
      ])
      const [changed, conflict] = responses.sort((a, b) => a.status - b.status)
      expect([changed.status, conflict.status, conflict.body.code]).toEqual([200, 409, 40902])
      expect(await departments.countBy({ name })).toBe(1)
    })
  })

  it('只撤销角色的新增权限后，原凭证不能新增，仍能修改', async () => {
    const client = applicants.requestAs(app, admin)
    const { body } = await client.post(types).send({ name: '办公' }).expect(201)
    const permission = await db.manager.findOneByOrFail(PermissionEntity, {
      code: 'expense_type:create',
    })
    const grant = { roleId: adminRoleId, permissionId: permission.id }
    await db.manager.delete(RolePermissionEntity, grant)
    try {
      await expectDenied(client.post(types).send({ name: '再次办公' }))
      await client.post(`${types}/${body.data.id}/update`).send({ name: '办公用品' }).expect(200)
    } finally {
      await db.manager.insert(RolePermissionEntity, grant)
    }
  })
})
