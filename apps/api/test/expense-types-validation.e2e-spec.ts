import { randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { QueryFailedError } from 'typeorm'
import { configureApp } from '@/configure-app.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'
import { ExpenseTypesModule } from '@/modules/expense-types/expense-types.module.js'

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
    save: vi.fn((value: ExpenseTypeEntity) => Promise.resolve(value)),
    findOneBy: vi.fn(),
    existsBy: vi.fn(),
  }

  function existing(): ExpenseTypeEntity {
    return Object.assign(new ExpenseTypeEntity(), {
      id: randomUUIDv7(),
      name: '交通',
      description: '',
      enabled: true,
    })
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [ExpenseTypesModule] })
      .overrideProvider(getRepositoryToken(ExpenseTypeEntity))
      .useValue(repository)
      .compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    repository.existsBy.mockResolvedValue(false)
    repository.insert.mockResolvedValue({})
  })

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
    repository.findOneBy.mockResolvedValueOnce(expenseType)

    const response = await request(app.getHttpServer())
      .post(`/api/v1/expense-types/${expenseType.id}/update`)
      .send({ description: ' 市内出行 ' })
      .expect(200)

    expect(response.body.data).toMatchObject({ name: '交通', description: '市内出行' })
    expect(repository.existsBy).not.toHaveBeenCalled()
  })

  it('编辑时名称和说明都没传返回 400', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/expense-types/${randomUUIDv7()}/update`)
      .send({})
      .expect(400)

    expect(response.body).toMatchObject({
      code: 400,
      message: '请求参数不合法：至少修改名称或说明中的一项',
    })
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
    repository.save.mockRejectedValueOnce(databaseError('23505', 'uq_expense_types_name'))

    const response = await request(app.getHttpServer())
      .post(`/api/v1/expense-types/${expenseType.id}/update`)
      .send({ name: '住宿' })
      .expect(409)

    expect(response.body).toMatchObject({ code: 40901 })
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
