import { applyDecorators, HttpStatus } from '@nestjs/common'
import { ApiCookieAuth, ApiOkResponse, ApiOperation } from '@nestjs/swagger'
import { ApiErrorResponse } from '@/common/openapi/http-responses.js'

function tokenResponse() {
  const requestId = { type: 'string', format: 'uuid' } as const
  return ApiOkResponse({
    description: 'data 为访问凭证。浏览器通过 Cookie 接收刷新凭证。',
    // Set-Cookie 属于响应头。Web 根据下方的响应体生成类型，data 仍然是访问凭证字符串。
    headers: {
      'X-Request-Id': { required: true, schema: requestId },
      'Set-Cookie': {
        description:
          'refresh_token，HttpOnly，SameSite=Strict，Path=/api/v1/auth，生产环境启用 Secure',
        required: true,
        schema: { type: 'string' },
      },
    },
    schema: {
      type: 'object',
      required: ['data', 'requestId'],
      properties: { data: { type: 'string', minLength: 1 }, requestId },
    },
  })
}

export function LoginDocs() {
  return applyDecorators(
    ApiOperation({ summary: '员工登录' }),
    tokenResponse(),
    ApiErrorResponse(HttpStatus.BAD_REQUEST, '登录参数有误'),
    ApiErrorResponse(HttpStatus.UNAUTHORIZED, '账号或密码错误'),
    ApiErrorResponse(HttpStatus.FORBIDDEN, '请求来源不受信任'),
    ApiErrorResponse(HttpStatus.PAYLOAD_TOO_LARGE, '请求体过大'),
    ApiErrorResponse(HttpStatus.UNSUPPORTED_MEDIA_TYPE, '登录请求需使用 JSON'),
    ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, '登录失败，未下发刷新凭证'),
  )
}

export function RefreshDocs() {
  return applyDecorators(
    ApiOperation({
      summary: '刷新登录凭证',
      description:
        '使用浏览器携带的刷新凭证续期，无需请求体。成功后旧凭证失效，失败时不覆盖 Cookie。',
    }),
    ApiCookieAuth('refreshToken'),
    tokenResponse(),
    ApiErrorResponse(HttpStatus.UNAUTHORIZED, '刷新凭证或会话无效，请重新登录'),
    ApiErrorResponse(HttpStatus.FORBIDDEN, '请求来源不受信任'),
    ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, '续期失败，未下发刷新凭证'),
  )
}
