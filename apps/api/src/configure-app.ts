import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common'
import { ErrorResponseFilter } from '@/common/filters/error-response.filter.js'
import { SuccessResponseInterceptor } from '@/common/interceptors/success-response.interceptor.js'
import { assignRequestId } from '@/common/middleware/request-id.middleware.js'
import { httpMethodMiddleware } from '@/common/middleware/http-method.middleware.js'
import { toValidationException } from '@/common/validation/validation-exception.js'

// 应用启动和 e2e 测试共用这个入口，确保路由前缀和全局响应处理一致。
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api/v1')
  // 先分配请求 ID，再检查方法。即使中途返回 405，前端仍能用同一个 ID 对照响应和日志。
  app.use(assignRequestId)
  app.use(httpMethodMiddleware)
  // 注册顺序只决定同类处理器的先后。路由守卫先决定谁能访问，管道再校验参数。
  // 拦截器包住后续处理，成功时包装数据，未捕获的异常交给下方过滤器。
  app.useGlobalInterceptors(new SuccessResponseInterceptor())
  // 只校验声明了 schema 的参数（如 @Body({ schema })），其余参数原样放行
  app.useGlobalPipes(new StandardSchemaValidationPipe({ exceptionFactory: toValidationException }))
  // 只注册一个兜底过滤器，所有异常都按统一错误格式返回
  app.useGlobalFilters(new ErrorResponseFilter(app.getHttpAdapter()))
}
