import { randomUUIDv7 } from 'node:crypto'
import { Logger, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource, In, type QueryRunner } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { configureApp } from '@/configure-app.js'
import { APPLICANT_ID_RESOLVER } from '@/modules/expense-reports/applicant-identity.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'

describe('新建草稿事务（PostgreSQL）', () => {
  const path = '/api/v1/expense-reports'
  const applicantId = randomUUIDv7()
  const types = [
    { name: '交通', enabled: true },
    { name: '住宿', enabled: true },
    { name: '停用类型', enabled: false },
  ].map(({ name, enabled }) => {
    // 确保每次都能测到大小写差异，即使随机部分碰巧全是数字。
    const id = 'a' + randomUUIDv7().slice(1)
    return { id, name: `${name}-${id.slice(-12)}`, enabled }
  })
  const now = new Date()
  const incurredOn = now.toISOString().slice(0, 10)
  const outOfRangeDate = new Date(now.getTime() - 92 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  const previousMonth = new Date(now)
  previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1, 1)
  // 上个月的第 32 天仍处于 90 天区间的字符串边界内，可单独检验日历有效性。
  const impossibleDate = `${previousMonth.toISOString().slice(0, 7)}-32`
  let app: INestApplication<App> | undefined
  let db: DataSource

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    readTestDatabaseConnection(process.env)
    const { AppModule } = await import('@/app.module.js')
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APPLICANT_ID_RESOLVER)
      .useValue(() => applicantId)
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
    configureApp(app)
    await app.init()
    db = app.get(DataSource)
    // TypeORM 会向插入对象回填数据库默认值，传副本保留响应契约所需的三列。
    await db.manager.insert(
      ExpenseTypeEntity,
      types.map((type) => ({ ...type })),
    )
  })

  afterEach(() => vi.restoreAllMocks())

  afterAll(async () => {
    try {
      if (db?.isInitialized) {
        await db.manager.delete(ExpenseReportEntity, { applicantId })
        await db.manager.delete(ExpenseTypeEntity, { id: In(types.map((type) => type.id)) })
      }
    } finally {
      await app?.close()
    }
  })

  function postDraft(body: object) {
    if (!app) throw new Error('测试 API 尚未启动')
    return request(app.getHttpServer()).post(path).send(body)
  }

  it('按提交顺序保存两条明细并返回与数据库一致的 201 详情', async () => {
    const reason = '出差明细'
    const items = [
      { expenseTypeId: types[1].id, amountCents: 10, incurredOn, description: '先提交的明细' },
      { expenseTypeId: types[0].id, amountCents: 20, incurredOn, description: '后提交的明细' },
    ]
    const response = await postDraft({ reason, items }).expect(201)

    const report = await db.manager.findOneByOrFail(ExpenseReportEntity, { applicantId, reason })
    expect(report).toMatchObject({ status: 'draft', totalCents: 30 })
    const savedItems = await db.manager.find(ExpenseReportItemEntity, {
      where: { reportId: report.id },
      order: { position: 'ASC' },
    })
    expect(savedItems).toMatchObject(items.map((item, index) => ({ ...item, position: index + 1 })))

    const requestId = response.get('X-Request-Id')
    expect(requestId).toEqual(expect.any(String))
    expect(response.body).toStrictEqual({
      requestId,
      data: {
        id: report.id,
        reason,
        status: 'draft',
        totalCents: 30,
        createdAt: report.createdAt.toISOString(),
        updatedAt: report.updatedAt.toISOString(),
        items: savedItems.map((item, index) => ({
          id: item.id,
          expenseType: types[1 - index],
          amountCents: item.amountCents,
          incurredOn: item.incurredOn,
          description: item.description,
        })),
      },
    })
  })

  it('同一启用类型的 UUID 用大写和小写提交时，两条明细都能保存', async () => {
    const type = types[0]
    const response = await postDraft({
      reason: '新建-类型 ID 大小写',
      items: [
        { expenseTypeId: type.id.toUpperCase(), amountCents: 10, incurredOn },
        { expenseTypeId: type.id, amountCents: 20, incurredOn },
      ],
    }).expect(201)

    expect(response.body.data.items).toMatchObject([
      { expenseType: type, amountCents: 10 },
      { expenseType: type, amountCents: 20 },
    ])
  })

  it('写入第二条明细时触发数据库故障，整张单据及明细一起回滚', async () => {
    const marker = randomUUIDv7().replaceAll('-', '')
    const trigger = `test_s5b_${marker}`
    const reason = `回滚-${marker}`
    const descriptions = [`首条-${marker}`, `故障-${marker}`]
    const failureMessage = 'S5b rollback probe saw the report and first item'

    // AFTER 触发器只匹配本用例的第二条明细，也能看到同一批插入的第一条。
    await db.transaction(async (manager) => {
      await manager.query(`
        CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM expense_reports
            WHERE id = NEW.report_id AND applicant_id = '${applicantId}' AND reason = '${reason}'
          ) AND EXISTS (
            SELECT 1 FROM expense_report_items
            WHERE report_id = NEW.report_id AND position = 1 AND description = '${descriptions[0]}'
          ) THEN
            RAISE EXCEPTION '${failureMessage}';
          END IF;
          RAISE EXCEPTION 'S5b rollback probe did not see the prior writes';
        END;
        $$
      `)
      await manager.query(`
        CREATE TRIGGER ${trigger}
        AFTER INSERT ON expense_report_items FOR EACH ROW
        WHEN (NEW.position = 2 AND NEW.description = '${descriptions[1]}')
        EXECUTE FUNCTION ${trigger}()
      `)
    })

    try {
      const loggedError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
      const response = await postDraft({
        reason,
        items: descriptions.map((description, index) => ({
          expenseTypeId: types[index].id,
          amountCents: (index + 1) * 10,
          incurredOn,
          description,
        })),
      }).expect(500)

      const requestId = response.get('X-Request-Id')
      expect(requestId).toEqual(expect.any(String))
      expect(response.body).toStrictEqual({
        code: 500,
        message: 'Internal server error',
        requestId,
      })
      expect(loggedError).toHaveBeenCalledWith(
        expect.objectContaining({
          driverError: expect.objectContaining({ message: failureMessage }),
        }),
      )
      expect(await db.manager.countBy(ExpenseReportEntity, { applicantId, reason })).toBe(0)
      expect(
        await db.manager.countBy(ExpenseReportItemEntity, { description: In(descriptions) }),
      ).toBe(0)
    } finally {
      await db.transaction(async (manager) => {
        await manager.query(`DROP TRIGGER ${trigger} ON expense_report_items`)
        await manager.query(`DROP FUNCTION ${trigger}()`)
      })
    }
  })

  it('批量读取报销类型时，在草稿写入的同一事务内取得共享锁', async () => {
    const queries: { sql: string; runner?: QueryRunner; inTransaction: boolean }[] = []
    vi.spyOn(db.logger, 'logQuery').mockImplementation((sql, _parameters, runner) => {
      queries.push({ sql, runner, inTransaction: runner?.isTransactionActive === true })
    })

    await postDraft({
      reason: '类型共享锁',
      items: types.slice(0, 2).map(({ id }) => ({
        expenseTypeId: id,
        amountCents: 10,
        incurredOn,
      })),
    }).expect(201)

    const typeReads = queries.filter(
      ({ sql }) => /\bexpense_types\b/i.test(sql) && /\bFOR\s+SHARE\b/i.test(sql),
    )
    const reportWriteIndex = queries.findIndex(
      ({ sql }) => /^\s*INSERT\b/i.test(sql) && /\bexpense_reports\b/i.test(sql),
    )

    expect(typeReads).toHaveLength(1)
    expect(typeReads[0].inTransaction).toBe(true)
    expect(reportWriteIndex).toBeGreaterThan(queries.indexOf(typeReads[0]))
    const reportWrite = queries[reportWriteIndex]
    expect(reportWrite.inTransaction).toBe(true)
    expect(typeReads[0].runner).toBe(reportWrite?.runner)
  })

  it.each([
    {
      reason: '类型不存在',
      field: 'expenseTypeId',
      invalid: { expenseTypeId: randomUUIDv7() },
    },
    {
      reason: '类型已停用',
      field: 'expenseTypeId',
      invalid: { expenseTypeId: types[2].id },
    },
    {
      reason: '日期超过90天',
      field: 'incurredOn',
      invalid: { incurredOn: outOfRangeDate },
    },
    {
      reason: '日历上没有该日期',
      field: 'incurredOn',
      invalid: { incurredOn: impossibleDate },
    },
  ])('第二条明细「$reason」返回 400 并定位字段', async ({ reason, field, invalid }) => {
    const marker = randomUUIDv7()
    const descriptions = [`首条-${marker}`, `次条-${marker}`]
    const item = { expenseTypeId: types[0].id, amountCents: 10, incurredOn }
    const response = await postDraft({
      reason,
      items: [
        { ...item, description: descriptions[0] },
        { ...item, ...invalid, description: descriptions[1] },
      ],
    }).expect(400)

    const requestId = response.get('X-Request-Id')
    expect(requestId).toEqual(expect.any(String))
    expect(response.body).toMatchObject({
      code: 400,
      requestId,
      fieldErrors: [{ path: ['items', 1, field], message: expect.any(String) }],
    })
    expect(await db.manager.countBy(ExpenseReportEntity, { applicantId, reason })).toBe(0)
    expect(
      await db.manager.countBy(ExpenseReportItemEntity, { description: In(descriptions) }),
    ).toBe(0)
  })
})
