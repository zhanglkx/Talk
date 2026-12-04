import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common'
import { ErrorResponseFilter } from '@/common/filters/error-response.filter.js'
import { SuccessResponseInterceptor } from '@/common/interceptors/success-response.interceptor.js'
import { assignRequestId } from '@/common/middleware/request-id.middleware.js'
import { httpMethodMiddleware } from '@/common/middleware/http-method.middleware.js'
import { toValidationException } from '@/common/validation/validation-exception.js'

// 应用启动和 e2e 测试共用这个入口，确保路由前缀和全局响应处理一致。
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api/v1')
  app.use(assignRequestId)
  app.use(httpMethodMiddleware)
  app.useGlobalInterceptors(new SuccessResponseInterceptor())
  // 只校验声明了 schema 的参数（如 @Body({ schema })），其余参数原样放行
  app.useGlobalPipes(new StandardSchemaValidationPipe({ exceptionFactory: toValidationException }))
  // 只注册一个兜底过滤器，所有异常都按统一错误格式返回
  app.useGlobalFilters(new ErrorResponseFilter(app.getHttpAdapter()))
}
