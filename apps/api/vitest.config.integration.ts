import { randomBytes } from 'node:crypto'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  envDir: false,
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // 集成测试会启动 AppModule，每次运行使用独立的临时密钥。
    env: {
      JWT_SECRET: randomBytes(32).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
      JWT_EXPIRES_IN: '900',
    },
    include: ['test/**/*.integration-spec.ts'],
  },
})
