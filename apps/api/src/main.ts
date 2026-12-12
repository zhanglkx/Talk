import { NestFactory } from '@nestjs/core'
import { AppModule } from '@/app.module.js'
import { configureApp } from '@/configure-app.js'
import { configureOpenApi } from '@/configure-openapi.js'

async function bootstrap() {
  // AppModule 决定加载哪些模块和依赖。configureApp 负责这些模块共用的 HTTP 行为。
  const app = await NestFactory.create(AppModule)
  configureApp(app)
  if (process.env.NODE_ENV !== 'production') {
    configureOpenApi(app)
  }
  // 只监听本机：开发机上的 API 不暴露给同一局域网里的其他设备
  await app.listen(process.env.PORT ?? 3000, '127.0.0.1')
}
await bootstrap()
