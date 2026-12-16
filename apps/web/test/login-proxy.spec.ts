import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { createServer as createViteServer } from 'vite'
import { expect, it } from 'vitest'
import { createHttpClient } from '@/api/http/client.ts'
import viteConfig from '../vite.config.ts'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法获取测试端口')
  return `http://127.0.0.1:${address.port}`
}

it('开发代理保留登录页的 Host 和请求原有的 Origin，供 API 判断是否同源', async () => {
  // 使用独立端口模拟 API，只回显来源相关的两个请求头。
  await using api = createServer(({ headers }, response) => {
    const data = { host: headers.host, origin: headers.origin }
    response.end(JSON.stringify({ data, requestId: 'test-proxy' }))
  })
  const target = await listen(api)
  const proxy = viteConfig.server?.proxy?.['/api']
  if (!proxy) throw new Error('缺少 /api 开发代理')
  const vite = await createViteServer({
    configFile: false,
    envDir: false,
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    server: {
      middlewareMode: true,
      hmr: false,
      watch: null,
      proxy: { '/api': typeof proxy === 'string' ? target : { ...proxy, target } },
    },
  })
  try {
    await using web = createServer(vite.middlewares)
    const page = await listen(web)
    const client = createHttpClient({ baseURL: `${page}/api/v1` })
    for (const origin of [page, 'https://other.example.test']) {
      const echo = await client.post('/auth/login', {}, { anonymous: true, headers: { origin } })
      expect(echo).toEqual({ host: new URL(page).host, origin })
    }
  } finally {
    await vite.close()
  }
})
