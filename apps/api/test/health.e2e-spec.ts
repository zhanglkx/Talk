import { Test, TestingModule } from '@nestjs/testing'
import { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { App } from 'supertest/types.js'
import { configureApp } from '@/configure-app.js'
import { configureOpenApi } from '@/configure-openapi.js'
import { HealthModule } from '@/health/health.module.js'
import { jsonBodyContract } from './support/openapi-contract.js'

describe('HealthController (e2e)', () => {
  let app: INestApplication<App>

  beforeEach(async () => {
    // 只导入要测的 HealthModule：健康检查用不到数据库，测试也就不依赖数据库和本机的 .env。
    // 导入整个 AppModule 的话，TypeORM 会先去连库，数据库连不上时这个测试会超时失败
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [HealthModule],
    }).compile()

    app = moduleFixture.createNestApplication()
    // 和 main.ts 用同一份配置，否则测试里的应用没有 /api/v1 前缀
    configureApp(app)
    configureOpenApi(app)
    await app.init()
  })

  it('GET /api/v1/health 返回健康状态，响应体与响应头的请求 ID 一致', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200)
    const requestId = response.get('X-Request-Id')

    expect.soft(requestId).toEqual(expect.stringMatching(/\S/))
    expect(response.body).toStrictEqual({ data: { status: 'ok' }, requestId })
  })

  it('GET /api/v1/openapi.json 返回含健康检查路由的 OpenAPI 3.0 文档', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/openapi.json')
      .expect(200)
      .expect('Content-Type', /application\/json/)

    expect(response.body).toMatchObject({
      openapi: expect.stringMatching(/^3\.0\.\d+$/),
      paths: { '/api/v1/health': { get: expect.any(Object) } },
    })
  })

  it('健康检查的 OpenAPI 200 定义与实际 JSON 一致，并要求 data.status 和 requestId', async () => {
    const server = app.getHttpServer()
    const { body: document } = await request(server).get('/api/v1/openapi.json').expect(200)
    const ok = document.paths['/api/v1/health'].get.responses['200']
    expect(ok.headers['X-Request-Id']).toMatchObject({ required: true, schema: { format: 'uuid' } })
    expect(ok).toHaveProperty(['content', 'application/json', 'schema'])

    const contract = jsonBodyContract(
      ok.content['application/json'].schema,
      document.components?.schemas,
    )
    const { body } = await request(server).get('/api/v1/health').expect(200)
    expect(contract.safeParse(body).success).toBe(true)

    const { data, requestId } = body
    for (const invalid of [
      { data },
      { requestId },
      { data: {}, requestId },
      { data: { status: 'offline' }, requestId },
      { data: { status: 123 }, requestId },
      { data, requestId: 123 },
    ]) {
      expect(contract.safeParse(invalid).success).toBe(false)
    }
  })

  it('GET /api/v1/missing 返回 404、统一错误码和同一个请求 ID', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/missing')
    const requestId = response.get('X-Request-Id')

    expect.soft(response.status).toBe(404)
    expect.soft(response.body).toHaveProperty('code', 404)
    expect.soft(response.body).toHaveProperty('message', expect.stringMatching(/\S/))
    expect.soft(requestId).toEqual(expect.stringMatching(/\S/))
    expect.soft(response.body).toHaveProperty('requestId', requestId)
  })

  afterEach(async () => {
    await app.close()
  })
})
