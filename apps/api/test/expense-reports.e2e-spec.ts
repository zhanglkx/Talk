import { randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { configureApp } from '@/configure-app.js'
import { APPLICANT_ID_RESOLVER } from '@/modules/expense-reports/applicant-identity.js'
import type { CreateExpenseReportDto } from '@/modules/expense-reports/dto/create-expense-report.dto.js'
import type { GetExpenseReportDto } from '@/modules/expense-reports/dto/get-expense-report.dto.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { ExpenseReportsModule } from '@/modules/expense-reports/expense-reports.module.js'
import { ExpenseReportsService } from '@/modules/expense-reports/expense-reports.service.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'

const path = '/api/v1/expense-reports'
const item = { expenseTypeId: randomUUIDv7(), amountCents: 1, incurredOn: '2026-12-01' }
const validBody = { reason: '交', items: [item] }
const createDraft = vi.fn((applicantId: string, dto: CreateExpenseReportDto) => ({
  applicantId,
  ...dto,
}))
const listDrafts = vi.fn((_applicantId: string, { page, pageSize }: GetExpenseReportDto) => ({
  items: [],
  total: 0,
  page,
  pageSize,
}))

async function createApp({
  applicantIdResolver,
}: {
  applicantIdResolver?: () => string | undefined
} = {}): Promise<INestApplication<App>> {
  const builder = Test.createTestingModule({ imports: [ExpenseReportsModule] })
    .overrideProvider(getRepositoryToken(ExpenseReportEntity))
    .useValue({})
    .overrideProvider(getRepositoryToken(ExpenseReportItemEntity))
    .useValue({})
    .overrideProvider(getRepositoryToken(ExpenseTypeEntity))
    .useValue({})
    .overrideProvider(ExpenseReportsService)
    .useValue({ create: createDraft, findAll: listDrafts })

  if (applicantIdResolver) {
    builder.overrideProvider(APPLICANT_ID_RESOLVER).useValue(applicantIdResolver)
  }
  const fixture = await builder.compile()
  const app: INestApplication<App> = fixture.createNestApplication()
  configureApp(app)
  await app.init()
  return app
}

describe('草稿接口的申请人与请求参数 (e2e)', () => {
  let app: INestApplication<App>

  beforeAll(async () => {
    app = await createApp()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NODE_ENV', 'test')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  afterAll(async () => {
    await app.close()
  })

  it.each([
    { name: '省略分页', query: {}, expected: { page: 1, pageSize: 10 } },
    {
      name: '指定分页和关键词',
      query: { page: '2', pageSize: '1', keyword: '  打车  ' },
      expected: { page: 2, pageSize: 1, keyword: '打车' },
    },
  ])('列表在$name时向 Service 传入校验后的查询参数', async ({ query, expected }) => {
    await request(app.getHttpServer()).get(path).query(query).expect(200)

    expect(listDrafts).toHaveBeenCalledExactlyOnceWith(expect.any(String), expected)
  })

  it('列表拒绝重复的页码并在 400 响应中指出字段', async () => {
    const response = await request(app.getHttpServer()).get(`${path}?page=1&page=2`).expect(400)

    expect(response.body).toMatchObject({
      code: 400,
      fieldErrors: [{ path: ['page'], message: expect.any(String) }],
    })
    expect(listDrafts).not.toHaveBeenCalled()
  })

  it('列表拒绝用查询参数指定申请人', async () => {
    const response = await request(app.getHttpServer())
      .get(path)
      .query({ applicantId: randomUUIDv7() })
      .expect(400)

    expect(response.body).toMatchObject({
      code: 400,
      message: expect.stringContaining('applicantId'),
    })
    expect(listDrafts).not.toHaveBeenCalled()
  })

  it('接受事由、明细条数和金额的下限，交付已整理的 DTO', async () => {
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ ...validBody, reason: '  交  ' })
      .expect(201)

    const dto = { reason: '交', items: [{ ...item, description: '' }] }
    const requestId = response.get('X-Request-Id')
    expect(requestId).toEqual(expect.any(String))
    expect(createDraft).toHaveBeenCalledExactlyOnceWith(expect.any(String), dto)
    expect(response.body).toStrictEqual({
      data: { applicantId: expect.any(String), ...dto },
      requestId,
    })
  })

  it('接受事由 50 字、20 条明细、说明 100 字和最大金额', async () => {
    const maxItem = { ...item, amountCents: 5_000_000, description: '🚕'.repeat(100) }
    const body = { reason: '🚕'.repeat(50), items: Array.from({ length: 20 }, () => maxItem) }

    await request(app.getHttpServer()).post(path).send(body).expect(201)

    expect(createDraft).toHaveBeenCalledExactlyOnceWith(expect.any(String), body)
  })

  it.each([
    { scenario: '事由为空白', body: { ...validBody, reason: '   ' }, field: ['reason'] },
    {
      scenario: '事由超过 50 字',
      body: { ...validBody, reason: '交'.repeat(51) },
      field: ['reason'],
    },
    { scenario: '明细为空', body: { ...validBody, items: [] }, field: ['items'] },
    {
      scenario: '超过 20 条明细',
      body: { ...validBody, items: Array.from({ length: 21 }, () => item) },
      field: ['items'],
    },
    { scenario: '明细不是数组', body: { ...validBody, items: item }, field: ['items'] },
  ])('「$scenario」返回 400 及字段路径', async ({ body, field }) => {
    const response = await request(app.getHttpServer()).post(path).send(body).expect(400)

    const requestId = response.get('X-Request-Id')
    expect(requestId).toEqual(expect.any(String))
    expect(response.body).toStrictEqual({
      code: 400,
      message: '请求参数不合法',
      requestId,
      fieldErrors: [{ path: field, message: expect.any(String) }],
    })
    expect(createDraft).not.toHaveBeenCalled()
  })

  it.each([
    { scenario: '金额小于 1 分', changes: { amountCents: 0 }, field: 'amountCents' },
    {
      scenario: '金额超过上限',
      changes: { amountCents: 5_000_001 },
      field: 'amountCents',
    },
    { scenario: '金额不是整数', changes: { amountCents: 10.5 }, field: 'amountCents' },
    { scenario: '金额是字符串', changes: { amountCents: '10' }, field: 'amountCents' },
    { scenario: '日期格式不对', changes: { incurredOn: '2026-12-1' }, field: 'incurredOn' },
    { scenario: '类型 ID 格式不对', changes: { expenseTypeId: '交通' }, field: 'expenseTypeId' },
    {
      scenario: '说明超过 100 字',
      changes: { description: '🚕'.repeat(101) },
      field: 'description',
    },
  ])('第二条明细「$scenario」返回 400 并定位到该行', async ({ changes, field }) => {
    const response = await request(app.getHttpServer())
      .post(path)
      .send({ ...validBody, items: [item, { ...item, ...changes }] })
      .expect(400)

    expect(response.body).toMatchObject({
      code: 400,
      fieldErrors: [{ path: ['items', 1, field], message: expect.any(String) }],
    })
    expect(createDraft).not.toHaveBeenCalled()
  })

  it.each([
    { body: { ...validBody, applicantId: randomUUIDv7() }, field: 'applicantId' },
    { body: { ...validBody, items: [{ ...item, id: randomUUIDv7() }] }, field: 'id' },
  ])('拒绝多传的 $field 字段', async ({ body, field }) => {
    const response = await request(app.getHttpServer()).post(path).send(body).expect(400)

    expect(response.body).toMatchObject({ code: 400, message: expect.stringContaining(field) })
    expect(createDraft).not.toHaveBeenCalled()
  })

  it('开发和测试环境用同一个固定身份，查询串和请求头无法指定申请人', async () => {
    await request(app.getHttpServer()).post(path).send(validBody).expect(201)
    const [testApplicantId] = createDraft.mock.calls[0]
    expect(testApplicantId).toMatch(/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i)

    vi.stubEnv('NODE_ENV', 'development')
    await request(app.getHttpServer())
      .post(path)
      .query({ applicantId: randomUUIDv7() })
      .set('X-Applicant-Id', randomUUIDv7())
      .send(validBody)
      .expect(201)

    expect(createDraft).toHaveBeenLastCalledWith(testApplicantId, expect.any(Object))
    expect(createDraft).toHaveBeenCalledTimes(2)
  })

  it.each(['production', 'development-extra', undefined])(
    'NODE_ENV 为 %s 时没有身份，返回统一的 401',
    async (environment) => {
      vi.stubEnv('NODE_ENV', environment)

      const response = await request(app.getHttpServer())
        .post(path)
        .query({ applicantId: randomUUIDv7() })
        .set('X-Applicant-Id', randomUUIDv7())
        .send(validBody)
        .expect(401)

      const requestId = response.get('X-Request-Id')
      expect(requestId).toEqual(expect.any(String))
      expect(response.body).toStrictEqual({ code: 401, message: expect.any(String), requestId })
      expect(createDraft).not.toHaveBeenCalled()
    },
  )

  it('先检查申请人身份，再校验请求体', async () => {
    vi.stubEnv('NODE_ENV', 'production')

    await request(app.getHttpServer()).post(path).send({}).expect(401)

    expect(createDraft).not.toHaveBeenCalled()
  })

  it('测试可以替换身份解析入口', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const applicantId = randomUUIDv7()
    const overrideApp = await createApp({ applicantIdResolver: () => applicantId })

    try {
      await request(overrideApp.getHttpServer()).post(path).send(validBody).expect(201)
      expect(createDraft).toHaveBeenCalledExactlyOnceWith(applicantId, expect.any(Object))
    } finally {
      await overrideApp.close()
    }
  })
})
