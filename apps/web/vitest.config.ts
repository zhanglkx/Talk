import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// 复用 Vite 的别名，测试和页面解析到同一份业务模块。
export default mergeConfig(
  viteConfig,
  defineConfig({
    // 契约测试只访问用例创建的本机服务，开发机上的环境文件不应影响测试。
    envDir: false,
    test: {
      // 根目录的 pnpm test 并行启动两端。Web 单独存放缓存，避免清理时与 API 抢同一目录。
      fsModuleCachePath: 'node_modules/.vitest-cache',
      environment: 'node',
      include: ['test/**/*.spec.ts'],
    },
  }),
)
