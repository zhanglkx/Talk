import {
  Catch,
  HttpException,
  HttpStatus,
  IntrinsicException,
  Logger,
  type ArgumentsHost,
} from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import { isFieldError, type FieldError } from '@/common/field-error.js'
import type { ResponseWithRequestId } from '@/common/request-context.js'

// 统一错误契约，和成功响应的 { data, requestId } 对应
type ErrorResponseBody = {
  code: number
  message: string
  requestId: string
  fieldErrors?: FieldError[]
}

function errorResponse(status: number, body: ErrorResponseBody): HttpException {
  return new HttpException(body, status)
}

// 抛出方可以在响应对象里放整数 code 作为业务错误码；没有或不合法时用 HTTP 状态值
function getErrorCode(exception: HttpException): number {
  const details = exception.getResponse()
  if (
    typeof details !== 'string' &&
    'code' in details &&
    typeof details.code === 'number' &&
    Number.isSafeInteger(details.code)
  ) {
    return details.code
  }
  return exception.getStatus()
}

// 只输出结构合格的字段错误，并且只复制 path 和 message，避免把异常对象里的其他内容带给客户端。
// 有一项不合格就整组不输出：说明抛出方写错了，应由测试暴露，而不是只展示半份清单。
function getFieldErrors(exception: HttpException): FieldError[] | undefined {
  const details = exception.getResponse()
  if (typeof details === 'string' || !('fieldErrors' in details)) {
    return undefined
  }

  const list: unknown = details.fieldErrors
  if (!Array.isArray(list)) {
    return undefined
  }
  const items: unknown[] = list
  if (items.length === 0 || !items.every(isFieldError)) {
    return undefined
  }

  // 路径另建数组，响应数据不与异常对象共享引用。
  return items.map((item) => ({ path: [...item.path], message: item.message }))
}

// 所有异常都经过这一个过滤器，错误响应只有一种格式。
// 不按异常类型逐个登记：漏登记的类型（如 401、403、429，或请求体解析器抛出的 413）
// 会退回 Nest 的默认格式，响应里就没有 code 和 requestId，前端也没法统一处理。
@Catch()
export class ErrorResponseFilter extends BaseExceptionFilter<unknown> {
  private readonly logger = new Logger('ExceptionsHandler')

  override catch(exception: unknown, host: ArgumentsHost): void {
    const { requestId } = host.switchToHttp().getResponse<ResponseWithRequestId>().locals
    // 交给 Nest 的默认过滤器写出响应：响应头已经发出时，它只结束响应，不会再报错
    super.catch(this.toErrorResponse(exception, requestId), host)
  }

  private toErrorResponse(exception: unknown, requestId: string): HttpException {
    // 代码里主动抛出的 HTTP 异常：保留状态、提示，以及抛出方给的业务码和字段错误
    if (
      exception instanceof HttpException &&
      exception.getStatus() !== HttpStatus.INTERNAL_SERVER_ERROR
    ) {
      return errorResponse(exception.getStatus(), {
        code: getErrorCode(exception),
        message: exception.message,
        requestId,
        // 值为 undefined 时 JSON 序列化会省略这个键，对应契约里的可选字段
        fieldErrors: getFieldErrors(exception),
      })
    }
    // Express 中间件按 http-errors 约定抛出的错误，例如请求体超过大小限制时的 413。
    // 标记为不可公开（expose 为 false）的提示，getHttpErrorMessage 会换成标准状态描述
    if (this.isHttpError(exception) && exception.statusCode !== HttpStatus.INTERNAL_SERVER_ERROR) {
      return errorResponse(exception.statusCode, {
        code: exception.statusCode,
        message: this.getHttpErrorMessage(exception),
        requestId,
      })
    }

    // 其余都是 500：未知异常可能带着 SQL、堆栈等内部细节，只写进日志，响应里只给通用提示。
    // HttpException 属于 IntrinsicException，是代码主动抛出的，和 Nest 默认行为一样不记日志
    if (!(exception instanceof IntrinsicException)) {
      this.logger.error(exception)
    }
    return errorResponse(HttpStatus.INTERNAL_SERVER_ERROR, {
      code: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      requestId,
    })
  }
}
