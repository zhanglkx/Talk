import type { INestApplication } from '@nestjs/common'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'

export function configureOpenApi(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('星河报销 API')
    .setVersion('1.0')
    .setOpenAPIVersion('3.0.3')
    .addBearerAuth()
    .addCookieAuth('refresh_token', { type: 'apiKey' }, 'refreshToken')
    .build()

  // Web 从这份 JSON 生成 TypeScript 类型。文档描述接口形状，收到真实请求时仍由管道校验。
  SwaggerModule.setup('openapi', app, () => SwaggerModule.createDocument(app, config), {
    useGlobalPrefix: true,
    jsonDocumentUrl: 'openapi.json',
    ui: false,
    raw: ['json'],
  })
}
