import { randomUUIDv7 } from 'node:crypto'
import { Logger, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource, In } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { configureApp } from '@/configure-app.js'
import { APPLICANT_ID_RESOLVER } from '@/modules/expense-reports/applicant-identity.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'

type DraftItem = {
  id: string
  expenseType: { id: string; name: string; enabled: boolean }
  amountCents: number
  incurredOn: string
  description: string
}
type Draft = {
  id: string
  reason: string
  totalCents: number
  updatedAt: string
  items: DraftItem[]
}
type NewItem = { expenseTypeId: string; amountCents: number; description?: string }

describe('编辑草稿事务（PostgreSQL）', () => {
  const path = '/api/v1/expense-reports'
  const owner = randomUUIDv7()
  const otherApplicant = randomUUIDv7()
  const types = ['交通', '住宿', '待停用'].map((name) => {
    const id = randomUUIDv7()
    return { id, name: `${name}-${id.slice(-12)}`, enabled: true }
  })
  const [traffic, lodging, toDisable] = types
  const now = new Date()
  const incurredOn = now.toISOString().slice(0, 10)
  const outOfRangeDate = new Date(now.getTime() - 92 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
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

  afterEach(() => vi.restoreAllMocks())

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

  async function createDraft(reason: string, items: NewItem[]) {
    const response = await request(server())
      .post(path)
      .send({ reason, items: items.map((item) => ({ ...item, incurredOn })) })
      .expect(201)
    return response.body.data as Draft
  }

  function postUpdate(id: string, body: object) {
    return request(server()).post(`${path}/${id}/update`).send(body)
  }

  // 把详情里的一行还原成编辑请求里的原有行，带上原明细 ID。
  function keep({ id, expenseType, amountCents, incurredOn, description }: DraftItem) {
    return { id, expenseTypeId: expenseType.id, amountCents, incurredOn, description }
  }

  async function snapshot(reportId: string) {
    const report = await db.manager.findOneByOrFail(ExpenseReportEntity, { id: reportId })
    const items = await db.manager.find(ExpenseReportItemEntity, {
      where: { reportId },
      order: { position: 'ASC', id: 'ASC' },
    })
    return { report, items }
  }

  async function withDisabledType(run: () => Promise<void>) {
    await db.manager.update(ExpenseTypeEntity, { id: toDisable.id }, { enabled: false })
    try {
      await run()
    } finally {
      await db.manager.update(ExpenseTypeEntity, { id: toDisable.id }, { enabled: true })
    }
  }

  it('修改事由和金额、移除一行并新增一行，返回 200 且与数据库、详情一致', async () => {
    const draft = await createDraft('编辑-原事由', [
      { expenseTypeId: traffic.id, amountCents: 10, description: '保留并改金额' },
      { expenseTypeId: lodging.id, amountCents: 20, description: '将被移除' },
      { expenseTypeId: traffic.id, amountCents: 30, description: '保留并调到第一行' },
    ])
    const [first, removed, third] = draft.items
    const before = await snapshot(draft.id)

    const response = await postUpdate(draft.id, {
      reason: '  编辑-新事由  ',
      items: [
        keep(third),
        { ...keep(first), amountCents: 15 },
        { expenseTypeId: lodging.id, amountCents: 40, incurredOn, description: '新增' },
      ],
    }).expect(200)

    const requestId = response.get('X-Request-Id')
    expect(requestId).toEqual(expect.any(String))
    const data = response.body.data as Draft
    expect(data).toMatchObject({ id: draft.id, reason: '编辑-新事由', totalCents: 85 })
    expect(data.items.map(({ id }) => id).slice(0, 2)).toStrictEqual([third.id, first.id])
    expect(data.items[2].id).not.toBe(removed.id)
    expect(
      data.items.map(({ amountCents, description }) => ({ amountCents, description })),
    ).toStrictEqual([
      { amountCents: 30, description: '保留并调到第一行' },
      { amountCents: 15, description: '保留并改金额' },
      { amountCents: 40, description: '新增' },
    ])

    const after = await snapshot(draft.id)
    expect(after.report).toMatchObject({ reason: '编辑-新事由', totalCents: 85 })
    expect(after.report.updatedAt.getTime()).toBeGreaterThan(before.report.updatedAt.getTime())
    expect(after.items.map(({ id, position }) => ({ id, position }))).toStrictEqual(
      data.items.map(({ id }, index) => ({ id, position: index + 1 })),
    )
    expect(await db.manager.countBy(ExpenseReportItemEntity, { id: removed.id })).toBe(0)

    const detail = await request(server()).get(`${path}/${draft.id}`).expect(200)
    expect(response.body).toStrictEqual({ data: detail.body.data, requestId })
  })

  it('原有行的 ID 用大写提交时按同一行更新，不新增明细', async () => {
    const draft = await createDraft('编辑-大写 ID', [
      { expenseTypeId: traffic.id, amountCents: 10 },
    ])
    const [item] = draft.items

    const response = await postUpdate(draft.id, {
      reason: draft.reason,
      items: [{ ...keep(item), id: item.id.toUpperCase(), amountCents: 11 }],
    }).expect(200)

    expect(response.body.data.items).toMatchObject([{ id: item.id, amountCents: 11 }])
    expect(await db.manager.countBy(ExpenseReportItemEntity, { reportId: draft.id })).toBe(1)
  })

  it('同一份请求重复提交两次，明细条数不会累加', async () => {
    const draft = await createDraft('编辑-重复提交', [
      { expenseTypeId: traffic.id, amountCents: 10 },
    ])
    const body = {
      reason: draft.reason,
      items: [keep(draft.items[0]), { expenseTypeId: lodging.id, amountCents: 20, incurredOn }],
    }

    await postUpdate(draft.id, body).expect(200)
    const second = await postUpdate(draft.id, body).expect(200)

    expect(second.body.data).toMatchObject({ totalCents: 30 })
    expect(await db.manager.countBy(ExpenseReportItemEntity, { reportId: draft.id })).toBe(2)
  })

  it('类型停用后，原有行保留这个类型仍可保存，并返回停用状态', async () => {
    const draft = await createDraft('编辑-保留停用类型', [
      { expenseTypeId: toDisable.id, amountCents: 10 },
    ])

    await withDisabledType(async () => {
      const response = await postUpdate(draft.id, {
        reason: draft.reason,
        items: [{ ...keep(draft.items[0]), amountCents: 12 }],
      }).expect(200)

      expect(response.body.data.items).toMatchObject([
        { id: draft.items[0].id, amountCents: 12, expenseType: { ...toDisable, enabled: false } },
      ])
    })
  })

  it.each([
    {
      scenario: '新增行选择停用类型',
      field: 'expenseTypeId',
      items: (rows: DraftItem[]) => [
        ...rows.map(keep),
        { expenseTypeId: toDisable.id, amountCents: 30, incurredOn },
      ],
      index: 2,
    },
    {
      scenario: '原有行换成停用类型',
      field: 'expenseTypeId',
      items: (rows: DraftItem[]) => [
        keep(rows[0]),
        { ...keep(rows[1]), expenseTypeId: toDisable.id },
      ],
      index: 1,
    },
    {
      scenario: '新增行选择不存在的类型',
      field: 'expenseTypeId',
      items: (rows: DraftItem[]) => [
        ...rows.map(keep),
        { expenseTypeId: randomUUIDv7(), amountCents: 30, incurredOn },
      ],
      index: 2,
    },
    {
      scenario: '原有行的日期超过 90 天',
      field: 'incurredOn',
      items: (rows: DraftItem[]) => [
        keep(rows[0]),
        { ...keep(rows[1]), incurredOn: outOfRangeDate },
      ],
      index: 1,
    },
    {
      scenario: '明细 ID 不属于这张草稿',
      field: 'id',
      items: (rows: DraftItem[], foreignId: string) => [
        keep(rows[0]),
        { ...keep(rows[1]), id: foreignId },
      ],
      index: 1,
    },
    {
      scenario: '同一个明细 ID 提交两次',
      field: 'id',
      items: (rows: DraftItem[]) => [keep(rows[0]), { ...keep(rows[1]), id: rows[0].id }],
      index: 1,
    },
  ])('$scenario 返回 400 并定位到行，单据和明细保持原样', async ({ field, items, index }) => {
    const draft = await createDraft('编辑-拒绝', [
      { expenseTypeId: traffic.id, amountCents: 10 },
      { expenseTypeId: lodging.id, amountCents: 20 },
    ])
    const foreign = await createDraft('编辑-另一张', [
      { expenseTypeId: traffic.id, amountCents: 10 },
    ])
    const before = await snapshot(draft.id)

    await withDisabledType(async () => {
      const response = await postUpdate(draft.id, {
        reason: '编辑-不应保存',
        items: items(draft.items, foreign.items[0].id),
      }).expect(400)

      expect(response.body).toMatchObject({
        code: 400,
        requestId: response.get('X-Request-Id'),
        fieldErrors: [{ path: ['items', index, field], message: expect.any(String) }],
      })
    })
    expect(await snapshot(draft.id)).toStrictEqual(before)
    expect(await db.manager.countBy(ExpenseReportItemEntity, { reportId: foreign.id })).toBe(1)
  })

  it.each([
    { scenario: '其他申请人编辑别人的草稿', applicant: otherApplicant, ownDraft: true },
    { scenario: '编辑不存在的草稿', applicant: owner, ownDraft: false },
  ])('$scenario 返回 404 和 40402', async ({ applicant, ownDraft }) => {
    const draft = await createDraft('编辑-越权', [{ expenseTypeId: traffic.id, amountCents: 10 }])
    const id = ownDraft ? draft.id : randomUUIDv7()
    const before = await snapshot(draft.id)

    currentApplicant = applicant
    const response = await postUpdate(id, {
      reason: '编辑-越权改写',
      items: [{ ...keep(draft.items[0]), amountCents: 99 }],
    }).expect(404)

    expect(response.body).toStrictEqual({
      code: 40402,
      message: '草稿不存在',
      requestId: response.get('X-Request-Id'),
    })
    expect(await snapshot(draft.id)).toStrictEqual(before)
  })

  it('路径里的 ID 不是 UUID 时返回 400', async () => {
    const response = await postUpdate('not-a-uuid', {
      reason: '编辑',
      items: [{ expenseTypeId: traffic.id, amountCents: 10, incurredOn }],
    }).expect(400)

    expect(response.body).toMatchObject({ code: 400, requestId: response.get('X-Request-Id') })
  })

  it('更新单据、删除和修改旧行之后插入新行失败，整张草稿回到保存前', async () => {
    const marker = randomUUIDv7().replaceAll('-', '')
    const trigger = `test_s6_${marker}`
    const newReason = `回滚-${marker}`
    const failingDescription = `故障-${marker}`
    const failureMessage = 'S6 rollback probe saw the report, kept and removed rows'
    const draft = await createDraft('编辑-回滚前', [
      { expenseTypeId: traffic.id, amountCents: 10, description: '保留' },
      { expenseTypeId: lodging.id, amountCents: 20, description: '移除' },
    ])
    const [kept, removed] = draft.items
    const before = await snapshot(draft.id)

    // 触发器只在本用例的新行插入时运行，并确认此前三类写入都已经发生，再抛错。
    await db.transaction(async (manager) => {
      await manager.query(`
        CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM expense_reports
            WHERE id = NEW.report_id AND reason = '${newReason}' AND total_cents = 77
          ) AND EXISTS (
            SELECT 1 FROM expense_report_items WHERE id = '${kept.id}' AND amount_cents = 33
          ) AND NOT EXISTS (
            SELECT 1 FROM expense_report_items WHERE id = '${removed.id}'
          ) THEN
            RAISE EXCEPTION '${failureMessage}';
          END IF;
          RAISE EXCEPTION 'S6 rollback probe did not see the prior writes';
        END;
        $$
      `)
      await manager.query(`
        CREATE TRIGGER ${trigger}
        AFTER INSERT ON expense_report_items FOR EACH ROW
        WHEN (NEW.description = '${failingDescription}')
        EXECUTE FUNCTION ${trigger}()
      `)
    })

    try {
      const loggedError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
      const response = await postUpdate(draft.id, {
        reason: newReason,
        items: [
          { ...keep(kept), amountCents: 33 },
          {
            expenseTypeId: traffic.id,
            amountCents: 44,
            incurredOn,
            description: failingDescription,
          },
        ],
      }).expect(500)

      expect(response.body).toStrictEqual({
        code: 500,
        message: 'Internal server error',
        requestId: response.get('X-Request-Id'),
      })
      expect(loggedError).toHaveBeenCalledWith(
        expect.objectContaining({
          driverError: expect.objectContaining({ message: failureMessage }),
        }),
      )
      expect(await snapshot(draft.id)).toStrictEqual(before)
      expect(
        await db.manager.countBy(ExpenseReportItemEntity, { description: failingDescription }),
      ).toBe(0)
    } finally {
      await db.transaction(async (manager) => {
        await manager.query(`DROP TRIGGER ${trigger} ON expense_report_items`)
        await manager.query(`DROP FUNCTION ${trigger}()`)
      })
    }
  })
})
