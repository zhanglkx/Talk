import { randomUUIDv7 } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { configureApp } from '@/configure-app.js'
import { configureOpenApi } from '@/configure-openapi.js'
import { DepartmentsService } from '@/modules/organization/departments.service.js'
import { PermissionService } from '@/modules/rbac/permission.service.js'
import { apiWithoutDatabase, requestAs } from './support/http.js'
import { jsonBodyContract } from './support/openapi-contract.js'

describe('部门接口 (e2e)', () => {
  const path = '/api/v1/departments'
  const employeeId = randomUUIDv7()
  const hasPermission = vi.fn<PermissionService['hasPermission']>()
  const findAll = vi.fn<DepartmentsService['findAll']>()
  const create = vi.fn<DepartmentsService['create']>()
  const update = vi.fn<DepartmentsService['update']>()
  let app: INestApplication<App>

  beforeAll(async () => {
    const builder = await apiWithoutDatabase()
    const fixture = await builder
      .overrideProvider(PermissionService)
      .useValue({ hasPermission })
      .overrideProvider(DepartmentsService)
      .useValue({ findAll, create, update })
      .compile()
    app = fixture.createNestApplication({ logger: false })
    configureApp(app)
    configureOpenApi(app)
    await app.init()
  })

  beforeEach(() => vi.resetAllMocks())
  afterAll(async () => {
    vi.unstubAllEnvs()
    await app?.close()
  })

  it('未登录时查询和新增均返回 401，跳过权限检查和部门服务', async () => {
    await request(app.getHttpServer()).get(path).expect(401)
    await request(app.getHttpServer()).post(path).send({ name: '技术部' }).expect(401)
    expect(hasPermission).not.toHaveBeenCalled()
    expect(findAll).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  it('缺少新增权限时返回 40302，不调用新增服务', async () => {
    hasPermission.mockResolvedValue(false)
    const response = await requestAs(app, employeeId)
      .post(path)
      .send({ name: '技术部' })
      .expect(403)
    expect(hasPermission).toHaveBeenCalledExactlyOnceWith(employeeId, 'department:create')
    expect(response.body.code).toBe(40302)
    expect(create).not.toHaveBeenCalled()
  })

  it('有新增权限也不能跳过部门名校验', async () => {
    hasPermission.mockResolvedValue(true)
    const response = await requestAs(app, employeeId).post(path).send({ name: '  ' }).expect(400)
    expect(response.body.fieldErrors).toContainEqual(expect.objectContaining({ path: ['name'] }))
    expect(create).not.toHaveBeenCalled()
  })

  it('有新增权限时返回 201，服务收到去除首尾空白的部门名', async () => {
    const data = { id: randomUUIDv7(), name: '技术部', managerId: null, managerName: null }
    hasPermission.mockResolvedValue(true)
    create.mockResolvedValueOnce(data)
    const response = await requestAs(app, employeeId)
      .post(path)
      .send({ name: ' 技术部 ' })
      .expect(201)
    expect(hasPermission).toHaveBeenCalledExactlyOnceWith(employeeId, 'department:create')
    expect(create).toHaveBeenCalledExactlyOnceWith('技术部')
    expect(response.body).toStrictEqual({ data, requestId: response.get('X-Request-Id') })
  })

  it('新增部门的 OpenAPI 声明登录认证、请求体、成功和重名响应', async () => {
    const { body: document } = await requestAs(app, employeeId)
      .get('/api/v1/openapi.json')
      .expect(200)
    const operation = document.paths[path].post
    // 改名与新增注册在同一路径时，文档会丢掉新增操作的响应结构。
    expect(operation.operationId).toBe('DepartmentsController_create')
    expect(operation.security ?? document.security ?? []).toContainEqual({ bearer: [] })
    expect(operation.requestBody.required).toBe(true)
    const contract = (payload: { content: Record<string, { schema: object }> }) =>
      jsonBodyContract(payload.content['application/json'].schema, document.components.schemas)
    const input = contract(operation.requestBody)
    expect(input.safeParse({ name: '技术部' }).success).toBe(true)
    expect(input.safeParse({ name: '技术部', oldName: '研发部' }).success).toBe(false)
    expect(input.safeParse({ name: '技术部', managerId: null }).success).toBe(false)

    const requestId = randomUUIDv7()
    const data = { id: randomUUIDv7(), name: '技术部', managerId: null, managerName: null }
    const success = contract(operation.responses['201'])
    expect(success.safeParse({ data, requestId }).success).toBe(true)
    expect(success.safeParse({ data: true, requestId }).success).toBe(false)
    const conflict = contract(operation.responses['409'])
    expect(conflict.safeParse({ code: 40902, message: '部门名称已存在', requestId }).success).toBe(
      true,
    )
  })

  describe('修改部门名称', () => {
    const id = randomUUIDv7()
    const url = `${path}/${id}/update`
    const form = { oldName: '技术部', name: '研发部' }

    it('缺少改名权限时返回 40302，不执行新增或修改', async () => {
      hasPermission.mockResolvedValue(false)
      const response = await requestAs(app, employeeId).post(url).send(form).expect(403)
      expect(hasPermission).toHaveBeenCalledExactlyOnceWith(employeeId, 'department:update')
      expect(response.body.code).toBe(40302)
      expect(update).not.toHaveBeenCalled()
      expect(create).not.toHaveBeenCalled()
    })

    it.each([
      { reason: '部门编号格式错误', target: `${path}/invalid/update`, input: form },
      { reason: '未提供原名称', target: url, input: { name: form.name } },
      { reason: '原名称全是空白', target: url, input: { ...form, oldName: '  ' } },
      { reason: '原名称超过上限', target: url, input: { ...form, oldName: '甲'.repeat(101) } },
      { reason: '未提供新名称', target: url, input: { oldName: form.oldName } },
      { reason: '新名称全是空白', target: url, input: { ...form, name: '  ' } },
      {
        reason: '改名时同时指定主管',
        target: url,
        input: { ...form, managerId: employeeId },
      },
    ])('$reason 时返回 400，不写入', async ({ target, input }) => {
      hasPermission.mockResolvedValue(true)
      await requestAs(app, employeeId).post(target).send(input).expect(400)
      expect(update).not.toHaveBeenCalled()
      expect(create).not.toHaveBeenCalled()
    })

    it('OpenAPI 单独声明改名路径、部门编号和成功、找不到部门、重名的响应', async () => {
      const { body } = await requestAs(app, employeeId).get('/api/v1/openapi.json').expect(200)
      const operation = body.paths[`${path}/{id}/update`]?.post
      expect(operation).toBeDefined()
      expect(operation.parameters).toContainEqual(
        expect.objectContaining({
          name: 'id',
          in: 'path',
          required: true,
          schema: expect.objectContaining({ type: 'string', format: 'uuid' }),
        }),
      )
      expect(operation.requestBody.required).toBe(true)
      const input = jsonBodyContract(
        operation.requestBody.content['application/json'].schema,
        body.components.schemas,
      )
      expect(input.safeParse(form).success).toBe(true)
      expect(input.safeParse({ name: form.name }).success).toBe(false)
      expect(input.safeParse({ oldName: form.oldName }).success).toBe(false)
      expect(operation.responses['409'].description).toContain('40902')
      expect(operation.responses['409'].description).toContain('40905')
      for (const status of ['200', '400', '404', '409', '413']) {
        expect(operation.responses[status], status).toHaveProperty([
          'content',
          'application/json',
          'schema',
        ])
      }

      // 改名成功只返回编号和名称，误用新增部门的模型会要求额外的主管字段。
      const success = jsonBodyContract(
        operation.responses['200'].content['application/json'].schema,
        body.components.schemas,
      )
      const requestId = randomUUIDv7()
      const data = { id, name: '研发部' }
      expect(success.safeParse({ data, requestId }).success).toBe(true)
      for (const key of ['id', 'name']) {
        expect(success.safeParse({ data: { ...data, [key]: undefined }, requestId }).success).toBe(
          false,
        )
      }
    })
  })

  it('缺少 department:read 时返回 40302，不查询部门', async () => {
    hasPermission.mockResolvedValue(false)
    const response = await requestAs(app, employeeId).get(path).expect(403)
    expect(hasPermission).toHaveBeenCalledExactlyOnceWith(employeeId, 'department:read')
    expect(findAll).not.toHaveBeenCalled()
    expect(response.body).toStrictEqual({
      code: 40302,
      message: '没有操作权限',
      requestId: response.get('X-Request-Id'),
    })
  })

  it('有权限时返回部门列表，OpenAPI 允许空数组和主管空缺，但不能省略字段', async () => {
    const rows = [
      { id: randomUUIDv7(), name: '研发部', managerId: randomUUIDv7(), managerName: '员工甲' },
      { id: randomUUIDv7(), name: '财务部', managerId: null, managerName: null },
    ]
    hasPermission.mockResolvedValue(true)
    const client = requestAs(app, employeeId)
    const { body: document } = await client.get('/api/v1/openapi.json').expect(200)
    const operation = document.paths[path].get
    expect(operation.security).toContainEqual({ bearer: [] })
    const contract = jsonBodyContract(
      operation.responses['200'].content['application/json'].schema,
      document.components.schemas,
    )
    for (const data of [[], rows]) {
      findAll.mockResolvedValueOnce(data)
      const response = await client.get(path).expect(200)
      expect(response.body).toStrictEqual({ data, requestId: response.get('X-Request-Id') })
      expect(contract.safeParse(response.body).success).toBe(true)
    }
    for (const key of Object.keys(rows[1])) {
      const incomplete = { data: [{ ...rows[1], [key]: undefined }], requestId: randomUUIDv7() }
      expect(contract.safeParse(incomplete).success, key).toBe(false)
    }
  })
})
