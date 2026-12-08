import type { INestApplication } from '@nestjs/common'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'

export function configureOpenApi(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('星河报销 API')
    .setVersion('1.0')
    .setOpenAPIVersion('3.0.3')
    .build()

  SwaggerModule.setup('openapi', app, () => SwaggerModule.createDocument(app, config), {
    useGlobalPrefix: true,
    jsonDocumentUrl: 'openapi.json',
    ui: false,
    raw: ['json'],
  })
}
