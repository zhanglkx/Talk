import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { configureApp } from '@/configure-app.js'
import { HealthModule } from '@/health/health.module.js'

describe('只允许 GET 和 POST (e2e)', () => {
  let app: INestApplication<App>

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [HealthModule] }).compile()
    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  it.each(['put', 'patch', 'delete'] as const)(
    '%s 已有路由返回 405、统一错误格式和 Allow 响应头',
    async (method) => {
      const response = await request(app.getHttpServer())[method]('/api/v1/health')
      const requestId = response.get('X-Request-Id')

      expect(response.status).toBe(405)
      expect(requestId).toEqual(expect.stringMatching(/\S/))
      expect(response.body).toStrictEqual({
        code: 405,
        message: expect.stringMatching(/\S/),
        requestId,
      })
      const allowed = (response.get('Allow') ?? '').split(',').map((value) => value.trim())
      expect(allowed).toEqual(expect.arrayContaining(['GET', 'POST']))
      expect(allowed).not.toContain(method.toUpperCase())
    },
  )

  it('不存在的路由用 DELETE 也返回 405，方法检查在路由匹配之前', async () => {
    const response = await request(app.getHttpServer()).delete('/api/v1/missing')

    expect(response.status).toBe(405)
    expect(response.body).toMatchObject({ code: 405 })
  })

  it('POST 不受拦截，不存在的路由仍返回 404', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/missing')

    expect(response.status).toBe(404)
    expect(response.body).toMatchObject({ code: 404 })
  })

  it('HEAD 放行，由 GET 的处理器响应', async () => {
    await request(app.getHttpServer()).head('/api/v1/health').expect(200)
  })

  it('OPTIONS 放行，留给跨域预检；W11 配 CORS 之前由路由返回 404', async () => {
    const response = await request(app.getHttpServer()).options('/api/v1/health')

    expect(response.status).toBe(404)
    expect(response.body).toMatchObject({ code: 404 })
  })
})
