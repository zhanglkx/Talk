import { randomUUID } from 'node:crypto'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
  type INestApplication,
} from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { configureApp } from '@/configure-app.js'
import { configureOpenApi } from '@/configure-openapi.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'
import { ExpenseTypesModule } from '@/modules/expense-types/expense-types.module.js'
import { ExpenseTypesService } from '@/modules/expense-types/expense-types.service.js'
import { offlineTypeOrmModule } from './support/offline-typeorm.js'
import { jsonBodyContract } from './support/openapi-contract.js'

describe('ExpenseTypesController (e2e)', () => {
  let app: INestApplication<App>
  const existsBy = vi.fn()
  const find = vi.fn()

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [offlineTypeOrmModule(), ExpenseTypesModule],
    })
      .overrideProvider(getRepositoryToken(ExpenseTypeEntity))
      .useValue({ find, findOneBy: vi.fn().mockResolvedValue(null), existsBy })
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    configureOpenApi(app)
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('列表的 OpenAPI 200 定义接受空数组和实际类型记录，并要求完整的六个字段', async () => {
    const path = '/api/v1/expense-types'
    const server = app.getHttpServer()
    const record = {
      id: randomUUID(),
      name: '交通',
      description: '',
      enabled: false,
      createdAt: new Date('2026-12-01T02:00:00Z'),
      updatedAt: new Date('2026-12-02T03:00:00Z'),
    } satisfies ExpenseTypeEntity
    find.mockResolvedValueOnce([]).mockResolvedValueOnce([record])

    const empty = await request(server).get(path).expect(200)
    const populated = await request(server).get(path).expect(200)
    const requestId = populated.get('X-Request-Id')
    const item = {
      ...record,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    }
    expect(empty.body).toStrictEqual({ data: [], requestId: empty.get('X-Request-Id') })
    expect(populated.body).toStrictEqual({ data: [item], requestId })

    const { body: document } = await request(server).get('/api/v1/openapi.json').expect(200)
    const ok = document.paths[path].get.responses['200']
    expect(ok).toHaveProperty(['content', 'application/json', 'schema'])
    const contract = jsonBodyContract(
      ok.content['application/json'].schema,
      document.components?.schemas,
    )
    expect(contract.safeParse(empty.body).success).toBe(true)
    expect(contract.safeParse(populated.body).success).toBe(true)
    // 旧版本允许保存空名称，列表仍会原样返回这些记录。
    expect(contract.safeParse({ data: [{ ...item, name: '' }], requestId }).success).toBe(true)
    expect(contract.safeParse({ data: [] }).success).toBe(false)
    expect(contract.safeParse({ data: item, requestId }).success).toBe(false)
    for (const key of Object.keys(item)) {
      expect(
        contract.safeParse({ data: [{ ...item, [key]: undefined }], requestId }).success,
        key,
      ).toBe(false)
    }
    for (const invalid of [{ enabled: 'false' }, { createdAt: '昨天' }, { updatedAt: '今天' }]) {
      expect(contract.safeParse({ data: [{ ...item, ...invalid }], requestId }).success).toBe(false)
    }
  })

  it('停用不存在的报销类型时返回 404、业务错误码和同一个请求 ID', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/expense-types/${randomUUID()}/disable`)
      .expect(404)
    const requestId = response.get('X-Request-Id')

    expect(requestId).toEqual(expect.stringMatching(/\S/))
    expect(response.body).toStrictEqual({
      code: 40401,
      message: '报销类型不存在',
      requestId,
    })
  })

  it('停用报销类型时 ID 格式错误应返回 400、校验错误码和同一个请求 ID', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types/abc/disable')
      .expect(400)
    const requestId = response.get('X-Request-Id')

    expect(requestId).toEqual(expect.stringMatching(/\S/))
    expect(response.body).toStrictEqual({
      code: 400,
      message: expect.stringMatching(/\S/),
      requestId,
    })
  })

  it('校验异常携带字段错误时保留字段路径和提示', async () => {
    const amountError = { path: ['items', 1, 'amountCents'], message: '金额必须大于 0' }
    const reasonError = { path: ['reason'], message: '请填写事由' }
    vi.spyOn(app.get(ExpenseTypesService), 'create').mockRejectedValueOnce(
      new BadRequestException({
        message: '请求参数不合法',
        fieldErrors: [{ ...amountError, detail: 'test-only-detail' }, reasonError],
      }),
    )

    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .send({ name: '交通' })
      .expect(400)
    const requestId = response.get('X-Request-Id')

    expect(requestId).toEqual(expect.stringMatching(/\S/))
    expect(response.body).toStrictEqual({
      code: 400,
      message: '请求参数不合法',
      requestId,
      fieldErrors: [amountError, reasonError],
    })
  })

  it.each([
    { scenario: '空列表', fieldErrors: [] },
    {
      scenario: '一条错误的路径含负数下标',
      fieldErrors: [
        { path: ['reason'], message: '请填写事由' },
        { path: ['items', -1, 'amountCents'], message: '金额必须大于 0' },
      ],
    },
  ])('字段错误为「$scenario」时省略整组 fieldErrors', async ({ fieldErrors }) => {
    vi.spyOn(app.get(ExpenseTypesService), 'create').mockRejectedValueOnce(
      new BadRequestException({ message: '请求参数不合法', fieldErrors }),
    )

    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .send({ name: '交通' })
      .expect(400)

    expect(response.body).not.toHaveProperty('fieldErrors')
  })

  it('新增同名报销类型时返回 409、重名错误码和同一个请求 ID', async () => {
    existsBy.mockResolvedValueOnce(true)
    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .send({ name: '交通' })
      .expect(409)
    const requestId = response.get('X-Request-Id')

    expect(requestId).toEqual(expect.stringMatching(/\S/))
    expect(response.body).toMatchObject({
      code: 40901,
      message: '名称已存在',
      requestId,
    })
  })

  it.each([
    { scenario: '缺失', exception: new ConflictException('操作冲突') },
    {
      scenario: '字符串',
      exception: new ConflictException({ code: '40901', message: '操作冲突' }),
    },
  ])('业务码为「$scenario」时，409 返回通用冲突码', async ({ exception }) => {
    vi.spyOn(app.get(ExpenseTypesService), 'create').mockRejectedValueOnce(exception)

    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .send({ name: '交通' })
      .expect(409)
    const requestId = response.get('X-Request-Id')

    expect(requestId).toEqual(expect.stringMatching(/\S/))
    expect(response.body).toMatchObject({ code: 409, message: '操作冲突', requestId })
  })

  it.each([
    new Error('test-only-internal-detail'),
    new InternalServerErrorException('test-only-internal-detail'),
  ])('查询报销类型遇到 $name 时返回统一 500，并隐藏内部错误详情', async (error) => {
    vi.spyOn(app.get(ExpenseTypesService), 'findAll').mockRejectedValueOnce(error)

    const response = await request(app.getHttpServer()).get('/api/v1/expense-types').expect(500)
    const requestId = response.get('X-Request-Id')

    expect(requestId).toEqual(expect.stringMatching(/\S/))
    expect(response.text).not.toContain(error.message)
    expect(response.body).toStrictEqual({
      code: 500,
      message: expect.stringMatching(/\S/),
      requestId,
    })
  })

  it('服务暂时不可用时保留原来的 503 状态和提示，并按统一格式返回', async () => {
    vi.spyOn(app.get(ExpenseTypesService), 'findAll').mockRejectedValueOnce(
      new ServiceUnavailableException('服务暂时不可用'),
    )

    const response = await request(app.getHttpServer()).get('/api/v1/expense-types').expect(503)
    expect(response.body).toStrictEqual({
      code: 503,
      message: '服务暂时不可用',
      requestId: response.get('X-Request-Id'),
    })
  })

  // 错误格式不能依赖逐个登记异常类型：W03 的 401、W04 的 403、W06 的 429 都要自动遵守同一约定
  it.each([
    { scenario: '401', exception: new UnauthorizedException('请先登录'), code: 401 },
    { scenario: '403', exception: new ForbiddenException('没有操作权限'), code: 403 },
    {
      scenario: '429',
      exception: new HttpException('请求过于频繁', HttpStatus.TOO_MANY_REQUESTS),
      code: 429,
    },
    {
      scenario: '带业务码的 401',
      exception: new UnauthorizedException({ code: 40101, message: '登录已过期' }),
      code: 40101,
    },
  ])('「$scenario」也返回统一错误格式和同一个请求 ID', async ({ exception, code }) => {
    vi.spyOn(app.get(ExpenseTypesService), 'findAll').mockRejectedValueOnce(exception)

    const response = await request(app.getHttpServer())
      .get('/api/v1/expense-types')
      .expect(exception.getStatus())
    const requestId = response.get('X-Request-Id')

    expect(requestId).toEqual(expect.stringMatching(/\S/))
    expect(response.body).toStrictEqual({ code, message: exception.message, requestId })
  })

  it('意外异常只记录请求 ID 和分类，不记录异常消息或附加的请求数据', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
    const error = Object.assign(new Error('内部诊断信息'), { body: { reason: '测试事由' } })
    vi.spyOn(app.get(ExpenseTypesService), 'findAll').mockRejectedValueOnce(error)

    const response = await request(app.getHttpServer()).get('/api/v1/expense-types').expect(500)

    expect(log.mock.calls).toStrictEqual([
      [{ requestId: response.get('X-Request-Id'), error: 'internal' }],
    ])
  })

  // 请求体解析发生在 Controller 之前，仍需保留中间件设置的请求 ID。
  it.each([
    { scenario: '请求体不是合法 JSON', body: '{"name":', status: 400 },
    {
      scenario: '请求体超过 100 KB',
      body: JSON.stringify({ name: 'x'.repeat(110_000) }),
      status: 413,
    },
  ])('「$scenario」时也返回统一错误格式', async ({ body, status }) => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(status)

    expect(response.body).toStrictEqual({
      code: status,
      message: expect.stringMatching(/\S/),
      requestId: response.get('X-Request-Id'),
    })
  })
})
