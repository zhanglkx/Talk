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

describe('部门列表 (e2e)', () => {
  const path = '/api/v1/departments'
  const employeeId = randomUUIDv7()
  const hasPermission = vi.fn<PermissionService['hasPermission']>()
  const findAll = vi.fn<DepartmentsService['findAll']>()
  let app: INestApplication<App>

  beforeAll(async () => {
    const builder = await apiWithoutDatabase()
    const fixture = await builder
      .overrideProvider(PermissionService)
      .useValue({ hasPermission })
      .overrideProvider(DepartmentsService)
      .useValue({ findAll })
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

  it('未登录时返回 401，跳过权限检查和部门查询', async () => {
    await request(app.getHttpServer()).get(path).expect(401)
    expect(hasPermission).not.toHaveBeenCalled()
    expect(findAll).not.toHaveBeenCalled()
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
