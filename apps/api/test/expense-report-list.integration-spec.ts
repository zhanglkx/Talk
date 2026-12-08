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

describe('草稿列表（PostgreSQL）', () => {
  const owner = randomUUIDv7()
  const otherApplicant = randomUUIDv7()
  const reasons = [
    'Taxi 手续费 5%_A\\B',
    'TAXI 手续费 50XA/B',
    ...Array.from({ length: 10 }, (_, i) => `住宿 ${i + 1}`),
  ]
  const ids = reasons.map(() => randomUUIDv7()).sort()
  // 第一条创建时间最新、ID 最小，其余同一时间创建。两种排序条件都影响分页结果。
  const drafts = reasons.map((reason, i) => ({
    applicantId: owner,
    id: ids[i],
    reason,
    status: 'draft' as const,
    totalCents: 100 + i,
    createdAt: new Date(i === 0 ? '2026-12-02T00:00:00Z' : '2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-03T00:00:00Z'),
  }))
  const otherDraft = { ...drafts[0], id: randomUUIDv7(), applicantId: otherApplicant }
  let applicantId = owner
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
    await db.manager.insert(ExpenseReportEntity, [...drafts, otherDraft])
  })

  beforeEach(() => {
    applicantId = owner
  })

  afterAll(async () => {
    try {
      if (db?.isInitialized) {
        await db.manager.delete(ExpenseReportEntity, { applicantId: In([owner, otherApplicant]) })
      }
    } finally {
      await app?.close()
    }
  })

  async function list(query: { page?: number; pageSize?: number; keyword?: string } = {}) {
    if (!app) throw new Error('测试 API 尚未启动')
    const response = await request(app.getHttpServer())
      .get('/api/v1/expense-reports')
      .query(query)
      .expect(200)
    return response.body.data as {
      items: { id: string }[]
      page: number
      pageSize: number
      total: number
    }
  }

  it('默认取前 10 条，翻页保持创建时间和 ID 倒序，空白关键词保持相同结果', async () => {
    const first = await list()
    const second = await list({ page: 2 })
    const expectedIds = [ids[0], ...ids.slice(1).reverse()]
    expect(first).toMatchObject({ page: 1, pageSize: 10, total: 12 })
    expect(second).toMatchObject({ page: 2, pageSize: 10, total: 12 })
    expect(first.items.map((item) => item.id)).toEqual(expectedIds.slice(0, 10))
    expect(second.items.map((item) => item.id)).toEqual(expectedIds.slice(10))
    expect(await list({ keyword: '   ' })).toStrictEqual(first)
  })

  it('列表行只包含约定的六个字段，时间以 UTC ISO 字符串返回', async () => {
    const { id, reason, status, totalCents, createdAt, updatedAt } = drafts[0]
    const result = await list({ pageSize: 1 })
    expect(result.items).toStrictEqual([
      {
        id,
        reason,
        status,
        totalCents,
        createdAt: createdAt.toISOString(),
        updatedAt: updatedAt.toISOString(),
      },
    ])
  })

  it('第二位申请人只看到自己的草稿，计数也限定为本人', async () => {
    applicantId = otherApplicant
    const result = await list({ keyword: 'taxi' })
    expect(result.total).toBe(1)
    expect(result.items.map((item) => item.id)).toEqual([otherDraft.id])
  })

  it('去除关键词两端空格并忽略大小写，页大小为 1 时第二页只取第二个匹配项', async () => {
    const result = await list({ keyword: '  aXi  ', pageSize: 1, page: 2 })
    expect(result).toMatchObject({ total: 2, page: 2, pageSize: 1 })
    expect(result.items.map((item) => item.id)).toEqual([ids[1]])
  })

  it.each(['%', '_', '\\'])('把关键词 %s 当作字面字符匹配', async (keyword) => {
    const result = await list({ keyword })
    expect(result.total).toBe(1)
    expect(result.items.map((item) => item.id)).toEqual([ids[0]])
  })

  it('页码超出结果范围时返回空列表并保留筛选后的总数', async () => {
    expect(await list({ keyword: 'taxi', page: 3, pageSize: 1 })).toStrictEqual({
      items: [],
      total: 2,
      page: 3,
      pageSize: 1,
    })
    expect(await list({ keyword: '机票' })).toStrictEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
    })
  })
})
