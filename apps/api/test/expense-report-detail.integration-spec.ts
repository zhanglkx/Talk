import { randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource, In } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { configureApp } from '@/configure-app.js'
import { APPLICANT_ID_RESOLVER } from '@/modules/expense-reports/applicant-identity.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'

describe('草稿详情（PostgreSQL）', () => {
  const path = '/api/v1/expense-reports'
  const owner = randomUUIDv7()
  const otherApplicant = randomUUIDv7()
  const types = ['交通', '住宿'].map((name) => {
    const id = randomUUIDv7()
    return { id, name: `${name}-${id.slice(-12)}`, enabled: true }
  })
  const incurredOn = new Date().toISOString().slice(0, 10)
  // 每个请求开始前由用例指定“当前申请人”，模拟两位不同的员工
  let currentApplicant = owner
  let app: INestApplication<App> | undefined
  let db: DataSource

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    readTestDatabaseConnection(process.env)
    const { AppModule } = await import('@/app.module.js')
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APPLICANT_ID_RESOLVER)
      .useValue(() => currentApplicant)
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
    configureApp(app)
    await app.init()
    db = app.get(DataSource)
    await db.manager.insert(
      ExpenseTypeEntity,
      types.map((type) => ({ ...type })),
    )
  })

  beforeEach(() => {
    currentApplicant = owner
  })

  afterAll(async () => {
    try {
      if (db?.isInitialized) {
        await db.manager.delete(ExpenseReportEntity, { applicantId: In([owner, otherApplicant]) })
        await db.manager.delete(ExpenseTypeEntity, { id: In(types.map((type) => type.id)) })
      }
    } finally {
      await app?.close()
    }
  })

  function server() {
    if (!app) throw new Error('测试 API 尚未启动')
    return app.getHttpServer()
  }

  async function createDraft(reason: string) {
    const response = await request(server())
      .post(path)
      .send({
        reason,
        items: [
          { expenseTypeId: types[1].id, amountCents: 10, incurredOn, description: '第一条' },
          { expenseTypeId: types[0].id, amountCents: 20, incurredOn },
        ],
      })
      .expect(201)
    return response.body.data as { id: string }
  }

  it('申请人读取自己的草稿，返回与新建时一致的详情', async () => {
    const created = await createDraft('详情-本人')

    const response = await request(server()).get(`${path}/${created.id}`).expect(200)

    const requestId = response.get('X-Request-Id')
    expect(requestId).toEqual(expect.any(String))
    expect(response.body).toStrictEqual({ data: created, requestId })
  })

  it('类型改名并停用后，详情显示当前名称和停用状态', async () => {
    const created = await createDraft('详情-停用类型')
    const renamed = `改名-${randomUUIDv7().slice(-12)}`
    await db.manager.update(
      ExpenseTypeEntity,
      { id: types[0].id },
      { name: renamed, enabled: false },
    )

    try {
      const response = await request(server()).get(`${path}/${created.id}`).expect(200)

      expect(response.body.data.items[1].expenseType).toStrictEqual({
        id: types[0].id,
        name: renamed,
        enabled: false,
      })
    } finally {
      await db.manager.update(ExpenseTypeEntity, { id: types[0].id }, types[0])
    }
  })

  it.each([
    { scenario: '其他申请人的草稿', applicant: otherApplicant, ownDraft: true },
    { scenario: '不存在的草稿', applicant: owner, ownDraft: false },
  ])('$scenario 返回 404 和 40402，不暴露单据是否存在', async ({ applicant, ownDraft }) => {
    const id = ownDraft ? (await createDraft('详情-越权')).id : randomUUIDv7()

    currentApplicant = applicant
    const response = await request(server()).get(`${path}/${id}`).expect(404)

    expect(response.body).toStrictEqual({
      code: 40402,
      message: '草稿不存在',
      requestId: response.get('X-Request-Id'),
    })
  })

  it('路径里的 ID 不是 UUID 时返回 400，不进入查询', async () => {
    const response = await request(server()).get(`${path}/not-a-uuid`).expect(400)

    expect(response.body).toMatchObject({ code: 400, requestId: response.get('X-Request-Id') })
  })
})
