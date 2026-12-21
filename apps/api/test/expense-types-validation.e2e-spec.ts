import { randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { QueryFailedError } from 'typeorm'
import { configureApp } from '@/configure-app.js'
import { configureOpenApi } from '@/configure-openapi.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'
import { ExpenseTypesModule } from '@/modules/expense-types/expense-types.module.js'
import { offlineTypeOrmModule } from './support/offline-typeorm.js'
import { jsonBodyContract } from './support/openapi-contract.js'

// 模拟 pg 驱动报出的数据库错误，只带过滤判断用到的两个字段
function databaseError(code: string, constraint: string): QueryFailedError {
  return new QueryFailedError(
    'INSERT',
    [],
    Object.assign(new Error('test-only'), { code, constraint }),
  )
}

describe('报销类型请求校验与重名 (e2e)', () => {
  let app: INestApplication<App>
  const repository = {
    create: vi.fn((value: Partial<ExpenseTypeEntity>) => value),
    insert: vi.fn(),
    update: vi.fn(),
    findOneBy: vi.fn(),
    existsBy: vi.fn(),
  }

  function existing(): ExpenseTypeEntity {
    return Object.assign(new ExpenseTypeEntity(), {
      id: randomUUIDv7(),
      name: '交通',
      description: '',
      enabled: true,
      createdAt: new Date('2026-12-01T00:00:00Z'),
      updatedAt: new Date('2026-12-01T00:00:00Z'),
    })
  }

  function mockStoredType(record: ExpenseTypeEntity) {
    // 两次读取分别返回写入前后的值，避免测试依赖同一个 JS 对象被原地修改。
    const before = Object.assign(new ExpenseTypeEntity(), record)
    repository.findOneBy.mockResolvedValueOnce(before).mockResolvedValueOnce(record)
    repository.update.mockImplementationOnce(
      (_where: unknown, changes: Partial<ExpenseTypeEntity>) => {
        Object.assign(record, changes)
        return Promise.resolve({ affected: 1 })
      },
    )
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [offlineTypeOrmModule(), ExpenseTypesModule],
    })
      .overrideProvider(getRepositoryToken(ExpenseTypeEntity))
      .useValue(repository)
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    configureOpenApi(app)
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    repository.existsBy.mockResolvedValue(false)
    repository.insert.mockResolvedValue({})
  })

  async function readPostOperation(path: string) {
    const { body: document } = await request(app.getHttpServer())
      .get('/api/v1/openapi.json')
      .expect(200)
    function contract(payload: { content: Record<string, { schema: object }> }) {
      expect(payload).toHaveProperty(['content', 'application/json', 'schema'])
      return jsonBodyContract(
        payload.content['application/json'].schema,
        document.components?.schemas,
      )
    }
    return { operation: document.paths[path].post, contract }
  }

  it('新建类型的 OpenAPI 契约与请求、201 成功、400 校验错误和 409 重名响应一致', async () => {
    const path = '/api/v1/expense-types'
    const server = app.getHttpServer()
    const { operation: create, contract } = await readPostOperation(path)

    expect(create.requestBody).toHaveProperty('required', true)
    const input = contract(create.requestBody)
    const body = { name: '交通' }
    expect(input.safeParse(body).success).toBe(true)
    expect(input.safeParse({ ...body, description: '市内出行' }).success).toBe(true)
    expect(input.safeParse({ description: '市内出行' }).success).toBe(false)
    expect(input.safeParse({ ...body, enabled: false }).success).toBe(false)

    const timestamp = new Date('2026-12-08T01:00:00Z')
    // TypeORM 在 insert 后将数据库生成的时间写回实体，HTTP 层负责序列化为字符串。
    repository.insert.mockImplementationOnce((row: ExpenseTypeEntity) => {
      row.createdAt = timestamp
      row.updatedAt = timestamp
      return Promise.resolve({})
    })
    const created = await request(server).post(path).send(body).expect(201)
    expect(created.body).toStrictEqual({
      data: {
        id: expect.any(String),
        name: '交通',
        description: '',
        enabled: true,
        createdAt: timestamp.toISOString(),
        updatedAt: timestamp.toISOString(),
      },
      requestId: created.get('X-Request-Id'),
    })
    const success = contract(create.responses['201'])
    expect(success.safeParse(created.body).success).toBe(true)
    expect(success.safeParse({ ...created.body, data: [created.body.data] }).success).toBe(false)
    expect(success.safeParse({ data: created.body.data }).success).toBe(false)

    const invalid = await request(server).post(path).send({ name: '   ' }).expect(400)
    expect(invalid.body.fieldErrors).toContainEqual({ path: ['name'], message: expect.any(String) })
    const badRequest = contract(create.responses['400'])
    expect(badRequest.safeParse(invalid.body).success).toBe(true)
    expect(badRequest.safeParse({ ...invalid.body, fieldErrors: 'name' }).success).toBe(false)

    repository.existsBy.mockResolvedValueOnce(true)
    const duplicate = await request(server).post(path).send(body).expect(409)
    expect(duplicate.body.code).toBe(40901)
    const conflict = contract(create.responses['409'])
    expect(conflict.safeParse(duplicate.body).success).toBe(true)
    expect(conflict.safeParse({ ...duplicate.body, code: '40901' }).success).toBe(false)
  })

  it.each(['update', 'disable', 'enable'] as const)(
    '%s 的 OpenAPI 记录 UUID 参数、200 单条记录、400 非法 ID 和 404 不存在',
    async (action) => {
      const route = `/api/v1/expense-types/{id}/${action}`
      const { operation, contract } = await readPostOperation(route)
      expect(operation.parameters).toContainEqual(
        expect.objectContaining({
          name: 'id',
          in: 'path',
          required: true,
          schema: expect.objectContaining({ type: 'string', format: 'uuid' }),
        }),
      )
      const body = action === 'update' ? { description: '差旅' } : undefined
      if (action !== 'update') expect(operation.requestBody).toBeUndefined()
      const post = (id: string) => {
        const req = request(app.getHttpServer()).post(route.replace('{id}', id))
        return body ? req.send(body) : req
      }
      const record = existing()
      record.enabled = action !== 'enable'
      mockStoredType(record)
      const ok = await post(record.id).expect(200)
      expect(ok.body.data).toMatchObject({
        id: record.id,
        description: action === 'update' ? '差旅' : '',
        enabled: action !== 'disable',
      })
      const success = contract(operation.responses['200'])
      expect(success.safeParse(ok.body).success).toBe(true)
      expect(success.safeParse({ ...ok.body, data: [ok.body.data] }).success).toBe(false)

      const invalid = await post('abc').expect(400)
      expect(invalid.body.code).toBe(400)
      expect(contract(operation.responses['400']).safeParse(invalid.body).success).toBe(true)
      repository.findOneBy.mockResolvedValueOnce(null)
      const missing = await post(randomUUIDv7()).expect(404)
      expect(missing.body.code).toBe(40401)
      expect(contract(operation.responses['404']).safeParse(missing.body).success).toBe(true)
    },
  )

  it('新增时去掉名称和说明的首尾空白再写入', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .send({ name: '  交通  ', description: ' 市内出行 ' })
      .expect(201)

    expect(response.body.data).toMatchObject({ name: '交通', description: '市内出行' })
    expect(repository.existsBy).toHaveBeenCalledWith({ name: '交通' })
  })

  it.each([
    { scenario: '缺少名称', body: {}, path: ['name'], message: '请填写名称' },
    {
      scenario: '名称为空字符串',
      body: { name: '' },
      path: ['name'],
      message: '名称需为 1～20 字',
    },
    {
      scenario: '名称只有空格',
      body: { name: '   ' },
      path: ['name'],
      message: '名称需为 1～20 字',
    },
    {
      scenario: '名称 21 字',
      body: { name: '交'.repeat(21) },
      path: ['name'],
      message: '名称需为 1～20 字',
    },
    {
      scenario: '名称 21 个 emoji',
      body: { name: '🚕'.repeat(21) },
      path: ['name'],
      message: '名称需为 1～20 字',
    },
    { scenario: '名称不是字符串', body: { name: 1 }, path: ['name'], message: '名称需为文本' },
    {
      scenario: '说明 101 字',
      body: { name: '交通', description: '说'.repeat(101) },
      path: ['description'],
      message: '说明最多 100 字',
    },
  ])('新增时「$scenario」返回 400 和对应字段错误', async ({ body, path, message }) => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .send(body)
      .expect(400)

    expect(response.body).toStrictEqual({
      code: 400,
      message: '请求参数不合法',
      requestId: response.get('X-Request-Id'),
      fieldErrors: [{ path, message }],
    })
    expect(repository.insert).not.toHaveBeenCalled()
  })

  it('名称恰好 20 个 emoji 时按 20 字通过', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .send({ name: '🚕'.repeat(20) })
      .expect(201)
  })

  it.each([
    {
      scenario: '带未知字段',
      send: (req: request.Test) => req.send({ name: '交通', enabled: false }),
      message: '请求参数不合法：不支持的字段：enabled',
    },
    {
      scenario: '请求体是数组',
      send: (req: request.Test) => req.send([]),
      message: '请求参数不合法：请求体需为 JSON 对象',
    },
    {
      scenario: '没有请求体',
      send: (req: request.Test) => req,
      message: '请求参数不合法：请求体需为 JSON 对象',
    },
  ])('新增时「$scenario」返回 400，问题写在外层提示里', async ({ send, message }) => {
    const response = await send(request(app.getHttpServer()).post('/api/v1/expense-types')).expect(
      400,
    )

    expect(response.body).toStrictEqual({
      code: 400,
      message,
      requestId: response.get('X-Request-Id'),
    })
    expect(repository.insert).not.toHaveBeenCalled()
  })

  it('编辑时只传说明可以保存，且不做名称查重', async () => {
    const expenseType = existing()
    mockStoredType(expenseType)

    const response = await request(app.getHttpServer())
      .post(`/api/v1/expense-types/${expenseType.id}/update`)
      .send({ description: ' 市内出行 ' })
      .expect(200)

    expect(response.body.data).toMatchObject({ name: '交通', description: '市内出行' })
    expect(repository.update).toHaveBeenCalledWith(
      { id: expenseType.id },
      { description: '市内出行' },
    )
    expect(repository.existsBy).not.toHaveBeenCalled()
  })

  it('编辑时名称和说明都没传返回 400', async () => {
    const { operation, contract } = await readPostOperation('/api/v1/expense-types/{id}/update')
    expect(operation.requestBody.required).toBe(true)
    const input = contract(operation.requestBody)
    for (const body of [
      { name: '住宿' },
      { description: '' },
      { name: '住宿', description: '酒店' },
    ]) {
      expect(input.safeParse(body).success).toBe(true)
    }
    expect(input.safeParse({}).success).toBe(false)
    expect(input.safeParse({ name: '住宿', enabled: false }).success).toBe(false)
    const response = await request(app.getHttpServer())
      .post(`/api/v1/expense-types/${randomUUIDv7()}/update`)
      .send({})
      .expect(400)

    expect(response.body).toMatchObject({
      code: 400,
      message: '请求参数不合法：至少修改名称或说明中的一项',
    })
    expect(contract(operation.responses['400']).safeParse(response.body).success).toBe(true)
    expect(repository.findOneBy).not.toHaveBeenCalled()
  })

  it('新增时预查重通过但写入撞到名称唯一约束，返回重名 409', async () => {
    repository.insert.mockRejectedValueOnce(databaseError('23505', 'uq_expense_types_name'))

    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .send({ name: '交通' })
      .expect(409)

    expect(response.body).toStrictEqual({
      code: 40901,
      message: '名称已存在',
      requestId: response.get('X-Request-Id'),
    })
  })

  it('改名时撞到名称唯一约束，返回重名 409', async () => {
    const expenseType = existing()
    repository.findOneBy.mockResolvedValueOnce(expenseType)
    repository.update.mockRejectedValueOnce(databaseError('23505', 'uq_expense_types_name'))

    const response = await request(app.getHttpServer())
      .post(`/api/v1/expense-types/${expenseType.id}/update`)
      .send({ name: '住宿' })
      .expect(409)

    expect(response.body).toMatchObject({ code: 40901 })
    const { operation, contract } = await readPostOperation('/api/v1/expense-types/{id}/update')
    expect(contract(operation.responses['409']).safeParse(response.body).success).toBe(true)
  })

  it('其他唯一约束冲突不当作重名，按未知错误返回 500', async () => {
    repository.insert.mockRejectedValueOnce(databaseError('23505', 'test_only_other_constraint'))

    const response = await request(app.getHttpServer())
      .post('/api/v1/expense-types')
      .send({ name: '交通' })
      .expect(500)

    expect(response.body).toMatchObject({ code: 500 })
  })
})
