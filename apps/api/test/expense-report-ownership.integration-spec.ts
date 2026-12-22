import { randomBytes, randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { getDataSourceToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource, In, type QueryRunner } from 'typeorm'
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
import { demoEmployees } from '@/database/seed-data.js'
import { seedDepartments } from '@/database/seed-departments.js'
import { seedEmployees } from '@/database/seed-employees.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { accessClaims } from './support/http.js'

describe('登录后的草稿归属与 W02 升级（PostgreSQL）', () => {
  const path = '/api/v1/expense-reports'
  const schema = `w03_drafts_${randomUUIDv7().replaceAll('-', '')}`
  // 旧单的申请人取自 W02 历史数据，不能跟着当前种子员工的 ID 一起变。
  const legacyApplicantId = '019aaf98-f000-7000-8000-000000000001'
  const legacyReportId = randomUUIDv7()
  const legacyItemId = randomUUIDv7()
  const expenseTypeId = randomUUIDv7()
  const password = randomBytes(24).toString('base64url')
  const incurredOn = new Date().toISOString().slice(0, 10)
  const created: string[] = []
  let db: DataSource
  let app: INestApplication<App>
  let first: request.Agent
  let second: request.Agent
  let schemaCreated = false

  async function prepareLegacyDraft(runner: QueryRunner) {
    await new CreateExpenseTypes1793351626145().up(runner)
    await new NameExpenseTypesPrimaryKey1793353278841().up(runner)
    await new CreateExpenseReports1795613331721().up(runner)
    await runner.query("INSERT INTO expense_types (id, name) VALUES ($1, '交通')", [expenseTypeId])
    await runner.query(
      `INSERT INTO expense_reports (id, applicant_id, reason, total_cents, created_at)
       VALUES ($1, $2, '历史车费', 100, now() - interval '1 day')`,
      [legacyReportId, legacyApplicantId],
    )
    await runner.query(
      `INSERT INTO expense_report_items
         (id, report_id, expense_type_id, amount_cents, incurred_on, description, position)
       VALUES ($1, $2, $3, 100, $4, '原始明细', 1)`,
      [legacyItemId, legacyReportId, expenseTypeId, incurredOn],
    )
  }

  function readAccessToken(response: request.Response, hasChangedInitialPassword: boolean) {
    const token: unknown = response.body.data?.accessToken
    if (typeof token !== 'string' || !token) throw new Error('响应缺少访问凭证')
    expect(response.body.data.hasChangedInitialPassword).toBe(hasChangedInitialPassword)
    return token
  }

  async function login(uid: string, password: string) {
    const server = app.getHttpServer()
    const response = await request(server)
      .post('/api/v1/auth/login')
      .send({ uid, password })
      .expect(200)
    return request.agent(server).set('Authorization', `Bearer ${readAccessToken(response, true)}`)
  }

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    // 为真实登录和草稿事务指定同一个独立 schema，不触碰已有演示员工和单据。
    db = new DataSource({
      type: 'postgres',
      ...readTestDatabaseConnection(process.env),
      entities: [
        DepartmentEntity,
        EmployeeEntity,
        AuthSessionEntity,
        RefreshTokenEntity,
        ExpenseTypeEntity,
        ExpenseReportEntity,
        ExpenseReportItemEntity,
      ],
      schema,
      synchronize: false,
    })
    await db.initialize()
    await db.transaction(async (manager) => {
      const runner = manager.queryRunner
      if (!runner) throw new Error('准备测试数据需要事务连接')
      await runner.createSchema(schema)
      // 历史迁移的原生 SQL 没写 schema，限制它只在本事务创建的空间内执行。
      await runner.query(`SET LOCAL search_path TO "${schema}"`)
      expect(await runner.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
      await prepareLegacyDraft(runner)
      await new CreateDepartmentsAndEmployees1797058223246().up(runner)
      await new CreateAuthSessionsAndRefreshTokens1797391945077().up(runner)
      await new AddEmployeeInitialPasswordStatus1797498204967().up(runner)
      await new CreateRbacTables1797692419263().up(runner)
      await new AddDepartmentManagerAndPermissions1797948623377().up(runner)
      await seedDepartments(manager.getRepository(DepartmentEntity))
      await seedEmployees(manager.getRepository(EmployeeEntity), password)
      // 草稿归属用例中的两人已完成首次改密。只在本套测试的独立空间设置。
      await manager.update(
        EmployeeEntity,
        { id: In([demoEmployees.alice.id, demoEmployees.bob.id]) },
        { hasChangedInitialPassword: true },
      )
    })
    schemaCreated = true

    const { AppModule } = await import('@/app.module.js')
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getDataSourceToken())
      .useValue(db)
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
    configureApp(app)
    await app.init()
    first = await login(demoEmployees.alice.uid, password)
    second = await login(demoEmployees.bob.uid, password)
  }, 30_000)

  afterEach(async () => {
    if (created.length) await db.manager.delete(ExpenseReportEntity, { id: In(created.splice(0)) })
  })

  afterAll(async () => {
    try {
      if (schemaCreated) await db.query(`DROP SCHEMA "${schema}" CASCADE`)
    } finally {
      await app?.close()
      if (db?.isInitialized) await db.destroy()
    }
  })

  function form(reason: string, amountCents: number, id?: string) {
    return { reason, items: [{ id, expenseTypeId, amountCents, incurredOn }] }
  }

  async function create(client: request.Agent, reason: string) {
    const response = await client.post(path).send(form(reason, 200)).expect(201)
    const draft = response.body.data as { id: string; items: { id: string }[] }
    created.push(draft.id)
    return draft
  }

  async function expectList(
    client: request.Agent,
    expectedIds: string[],
    total = expectedIds.length,
    query: { page?: number; pageSize?: number; keyword?: string } = {},
  ) {
    const { body } = await client.get(path).query(query).expect(200)
    expect(body.data.total).toBe(total)
    expect(body.data.items.map((row: { id: string }) => row.id)).toEqual(expectedIds)
  }

  async function snapshot(id: string) {
    return {
      report: await db.manager.findOneByOrFail(ExpenseReportEntity, { id }),
      items: await db.manager.find(ExpenseReportItemEntity, {
        where: { reportId: id },
        order: { position: 'ASC' },
      }),
    }
  }

  async function expectHidden(client: request.Agent, id: string) {
    const url = `${path}/${id}`
    const read = await client.get(url).expect(404)
    const edit = await client.post(`${url}/update`).send(form('尝试修改', 999)).expect(404)
    for (const response of [read, edit]) {
      expect(response.body).toStrictEqual({
        code: 40402,
        message: '草稿不存在',
        requestId: response.get('X-Request-Id'),
      })
    }
  }

  it('待改密员工登录和续期都能取得访问凭证，续期后仍需改密', async () => {
    const browser = request.agent(app.getHttpServer())
    const loginResponse = await browser
      .post('/api/v1/auth/login')
      .send({ uid: demoEmployees.emp203.uid, password })
      .expect(200)
    const initial = readAccessToken(loginResponse, false)
    const refreshed = await browser.post('/api/v1/auth/refresh').expect(200)
    expect(readAccessToken(refreshed, false) === initial).toBe(false)
  })

  it('待改密员工读写草稿均收到 403 和 40301，未写入草稿，仍可续期和退出', async () => {
    const browser = request.agent(app.getHttpServer())
    const loginResponse = await browser
      .post('/api/v1/auth/login')
      .send({ uid: demoEmployees.emp203.uid, password })
      .expect(200)
    const bearer = `Bearer ${readAccessToken(loginResponse, false)}`
    const before = await db.manager.count(ExpenseReportEntity)
    const read = await browser.get(path).set('Authorization', bearer)
    const write = await browser.post(path).set('Authorization', bearer).send(form('测试交通', 200))
    expect(await db.manager.count(ExpenseReportEntity)).toBe(before)
    for (const response of [read, write]) {
      expect.soft([response.status, response.body.code]).toEqual([403, 40301])
      expect(response.body.requestId).toBe(response.get('X-Request-Id'))
      expect(Object.hasOwn(response.body, 'data')).toBe(false)
    }
    const renewed = await browser.post('/api/v1/auth/refresh').expect(200)
    readAccessToken(renewed, false)
    await browser.post('/api/v1/auth/logout').expect(200)
  })

  it('首次改密输错原密码后能重试，成功后仅新密码可登录，重复改密不影响续期', async () => {
    const server = app.getHttpServer()
    const browser = request.agent(server)
    const { uid } = demoEmployees.emp205
    const newPassword = randomBytes(12).toString('hex') + 'Aa1!'
    const signedIn = await browser.post('/api/v1/auth/login').send({ uid, password }).expect(200)
    const initial = readAccessToken(signedIn, false)
    const change = (token: string, oldPassword: string) =>
      browser
        .post('/api/v1/auth/changePassword')
        .set('Authorization', `Bearer ${token}`)
        .send({ oldPassword, newPassword })

    const wrong = await change(initial, randomUUIDv7()).expect(400)
    expect(wrong.body.fieldErrors).toContainEqual({ path: ['oldPassword'], message: '原密码错误' })
    expect(Object.hasOwn(wrong.headers, 'set-cookie')).toBe(false)
    const changed = await change(initial, password).expect(200)
    const updated = readAccessToken(changed, true)
    expect(Object.keys(changed.body.data).sort()).toEqual([
      'accessToken',
      'hasChangedInitialPassword',
    ])
    const repeated = await change(updated, password).expect(409)
    expect(repeated.body.message).toBe('已经完成首次改密')
    expect(Object.hasOwn(repeated.headers, 'set-cookie')).toBe(false)
    const refreshed = await browser.post('/api/v1/auth/refresh').expect(200)
    await browser
      .get(path)
      .set('Authorization', `Bearer ${readAccessToken(refreshed, true)}`)
      .expect(200)

    await request(server).post('/api/v1/auth/login').send({ uid, password }).expect(401)
    const signedInAgain = await login(uid, newPassword)
    await signedInAgain.get(path).expect(200)
  })

  it('首次改密后两台设备的旧凭证都失效，新会话可以读取草稿，其他员工不受影响', async () => {
    const server = app.getHttpServer()
    const { uid } = demoEmployees.emp204
    const desktop = request.agent(server)
    const phone = request.agent(server)
    const tokens = await Promise.all(
      [desktop, phone].map(async (browser) => {
        const result = await browser.post('/api/v1/auth/login').send({ uid, password }).expect(200)
        return readAccessToken(result, false)
      }),
    )
    const rotated = await desktop.post('/api/v1/auth/refresh').expect(200)
    tokens.push(readAccessToken(rotated, false))
    // 单独保存新 Cookie，验证改密只需电脑的访问凭证，并保留两台设备的旧 Cookie 供复验。
    const afterChange = request.agent(server)
    const changed = await afterChange
      .post('/api/v1/auth/changePassword')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({ oldPassword: password, newPassword: randomBytes(12).toString('hex') + 'Aa1!' })
      .expect(200)
    const updated = readAccessToken(changed, true)
    for (const token of tokens) {
      await request(server).get(path).set('Authorization', `Bearer ${token}`).expect(401)
    }
    await desktop.post('/api/v1/auth/refresh').expect(401)
    await phone.post('/api/v1/auth/refresh').expect(401)
    await afterChange.get(path).set('Authorization', `Bearer ${updated}`).expect(200)
    const renewed = await afterChange.post('/api/v1/auth/refresh').expect(200)
    readAccessToken(renewed, true)
    await first.get(path).expect(200)
  })

  it('退出后原访问凭证仍在有效期内，读取和新建草稿都返回 401', async () => {
    const browser = request.agent(app.getHttpServer())
    const loginResponse = await browser
      .post('/api/v1/auth/login')
      .send({ uid: demoEmployees.alice.uid, password })
      .expect(200)
    const token = readAccessToken(loginResponse, true)
    const { sessionId } = await app.get(JwtService).verifyAsync<{ sessionId: string }>(token)
    await browser.post('/api/v1/auth/logout').expect(200)
    const session = await db.manager.findOneByOrFail(AuthSessionEntity, { id: sessionId })
    expect(session.revokedAt).toBeInstanceOf(Date)

    const client = request.agent(app.getHttpServer()).set('Authorization', `Bearer ${token}`)
    const before = await db.manager.count(ExpenseReportEntity)
    const read = await client.get(path)
    const write = await client.post(path).send(form('退出后的草稿', 200))
    // 实现有误时也清理本次写入，避免干扰后续用例。
    if (write.status === 201) created.push(write.body.data.id)
    expect.soft([read.status, write.status]).toEqual([401, 401])
    expect(await db.manager.count(ExpenseReportEntity)).toBe(before)
  })

  it.each(['会话不存在', '会话过期', '会话属于其他员工', '员工已停用'])(
    '%s 时，签名和有效期均正确的访问凭证也应返回 401',
    async (scenario) => {
      const jwt = app.get(JwtService)
      const claims = accessClaims(demoEmployees.alice.id)
      if (scenario !== '会话不存在') {
        await db.manager.insert(AuthSessionEntity, {
          id: claims.sessionId,
          employeeId: scenario === '会话属于其他员工' ? demoEmployees.bob.id : claims.sub,
          expiresAt: new Date(Date.now() + (scenario === '会话过期' ? -60_000 : 60_000)),
        })
      }
      if (scenario === '员工已停用') {
        await db.manager.update(EmployeeEntity, claims.sub, { enabled: false })
      }
      try {
        const token = await jwt.signAsync(claims)
        const response = await request(app.getHttpServer())
          .get(path)
          .set('Authorization', `Bearer ${token}`)
          .expect(401)
        expect(response.body).toStrictEqual({
          code: 401,
          message: '请重新登录',
          requestId: response.get('X-Request-Id'),
        })
      } finally {
        if (scenario === '员工已停用') {
          await db.manager.update(EmployeeEntity, claims.sub, { enabled: true })
        }
      }
    },
  )

  it('甲仅凭 Cookie 连续续期后仍只能读取自己的草稿，旧 Cookie 失效', async () => {
    const server = app.getHttpServer()
    const browser = request.agent(server)
    const loginResponse = await browser
      .post('/api/v1/auth/login')
      .send({ uid: demoEmployees.alice.uid, password })
      .expect(200)
    const cookies: unknown = loginResponse.headers['set-cookie']
    if (!Array.isArray(cookies) || typeof cookies[0] !== 'string')
      throw new Error('缺少登录 Cookie')
    const oldCookie = cookies[0].split(';')[0]
    const refresh = '/api/v1/auth/refresh'
    const firstRefresh = await browser.post(refresh).expect(200)
    const firstToken = readAccessToken(firstRefresh, true)
    expect(firstToken === readAccessToken(loginResponse, true)).toBe(false)
    const replay = await request(server).post(refresh).set('Cookie', oldCookie).expect(401)
    expect(Object.hasOwn(replay.headers, 'set-cookie')).toBe(false)
    const renewed = await browser.post(refresh).expect(200)
    const token = readAccessToken(renewed, true)
    expect(token === firstToken).toBe(false)
    const client = request.agent(server).set('Authorization', `Bearer ${token}`)
    await expectList(client, [legacyReportId])
  })

  it('甲能读回 W02 旧单和原明细，乙查不到也不能修改', async () => {
    await expectList(first, [legacyReportId])
    await expectList(second, [])
    const { body } = await first.get(`${path}/${legacyReportId}`).expect(200)
    expect(body.data).toMatchObject({
      id: legacyReportId,
      reason: '历史车费',
      totalCents: 100,
      items: [
        {
          id: legacyItemId,
          amountCents: 100,
          description: '原始明细',
          incurredOn,
          expenseType: { id: expenseTypeId },
        },
      ],
    })
    const before = await snapshot(legacyReportId)
    expect(before.report.applicantId).toBe(legacyApplicantId)
    await expectHidden(second, legacyReportId)
    expect(await snapshot(legacyReportId)).toStrictEqual(before)
  })

  it('新建时保存本人主键，列表、分页和搜索只统计本人草稿', async () => {
    const a = await create(first, '甲的车费')
    const b = await create(second, '乙的车费')
    expect((await snapshot(a.id)).report.applicantId).toBe(demoEmployees.alice.id)
    expect((await snapshot(b.id)).report.applicantId).toBe(demoEmployees.bob.id)
    await expectList(first, [a.id, legacyReportId])
    await expectList(second, [b.id])
    await expectList(first, [a.id], 2, { pageSize: 1, page: 1, keyword: '车费' })
    await expectList(first, [legacyReportId], 2, { pageSize: 1, page: 2, keyword: '车费' })
    await expectList(second, [b.id], 1, { pageSize: 1, keyword: '车费' })
    await expectList(second, [], 1, { pageSize: 1, page: 2, keyword: '车费' })
    await expectList(first, [a.id], 1, { keyword: '甲的' })
    await expectList(first, [], 0, { keyword: '乙的' })
    await expectList(second, [], 0, { keyword: '历史' })
  })

  it('乙编辑自己的草稿时不能使用甲的明细 ID，拒绝后两张单据均保持原样', async () => {
    const a = await create(first, '甲的草稿')
    const b = await create(second, '乙的草稿')
    const beforeA = await snapshot(a.id)
    const beforeB = await snapshot(b.id)
    const response = await second
      .post(`${path}/${b.id}/update`)
      .send(form('引用另一人的明细', 999, a.items[0].id))
      .expect(400)
    expect(response.body).toMatchObject({
      code: 400,
      fieldErrors: [{ path: ['items', 0, 'id'], message: expect.any(String) }],
    })
    expect(await snapshot(a.id)).toStrictEqual(beforeA)
    expect(await snapshot(b.id)).toStrictEqual(beforeB)
  })

  it.each(['甲', '乙'])(
    '员工%s可编辑本人草稿并读回，另一人读写该单与不存在的单据均返回相同的 404',
    async (name) => {
      const [owner, other] = name === '甲' ? [first, second] : [second, first]
      const draft = await create(owner, '编辑前')
      const url = `${path}/${draft.id}`
      const itemId = draft.items[0].id
      const read = await owner.get(url).expect(200)
      expect(read.body.data).toStrictEqual(draft)
      const saved = await owner
        .post(`${url}/update`)
        .send(form('编辑后', 350, itemId))
        .expect(200)
      const detail = await owner.get(url).expect(200)
      expect(detail.body.data).toStrictEqual(saved.body.data)
      expect(detail.body.data).toMatchObject({
        id: draft.id,
        reason: '编辑后',
        totalCents: 350,
        items: [{ id: itemId, amountCents: 350 }],
      })
      const before = await snapshot(draft.id)
      await expectHidden(other, draft.id)
      await expectHidden(other, randomUUIDv7())
      expect(await snapshot(draft.id)).toStrictEqual(before)
    },
  )
})
