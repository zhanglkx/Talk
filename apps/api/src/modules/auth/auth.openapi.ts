import { applyDecorators, HttpStatus } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  type SchemaObject,
} from '@nestjs/swagger'
import { ApiErrorResponse } from '@/common/openapi/http-responses.js'

function cookieResponse(description: string, cookieDescription: string, data: SchemaObject) {
  const requestId = { type: 'string', format: 'uuid' } as const
  return ApiOkResponse({
    description,
    headers: {
      'X-Request-Id': { required: true, schema: requestId },
      'Set-Cookie': {
        description: cookieDescription,
        required: true,
        schema: { type: 'string' },
      },
    },
    schema: {
      type: 'object',
      required: ['data', 'requestId'],
      properties: { data, requestId },
    },
  })
}

function tokenResponse(passwordState: 'current' | 'changed' = 'current') {
  return cookieResponse(
    'data 包含访问凭证和首次改密状态。刷新凭证仅通过 HttpOnly Cookie 下发。',
    'refresh_token，HttpOnly，SameSite=Strict，Path=/api/v1/auth，生产环境启用 Secure',
    {
      type: 'object',
      required: ['accessToken', 'hasChangedInitialPassword'],
      additionalProperties: false,
      properties: {
        accessToken: { type: 'string', minLength: 1, description: '访问凭证' },
        // 登录和续期返回当前状态，只有首次改密成功时才能保证为 true。
        hasChangedInitialPassword:
          passwordState === 'changed'
            ? { type: 'boolean', enum: [true], description: '已修改初始密码。' }
            : { type: 'boolean', description: '是否已修改初始密码。为 false 时需先修改密码。' },
      },
    },
  )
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

export function LogoutDocs() {
  return applyDecorators(
    ApiOperation({
      summary: '退出当前登录',
      description:
        '仅撤销 Cookie 对应的会话。缺少 Cookie、未匹配或已退出时也清除 Cookie 并返回成功。',
      security: [{ refreshToken: [] }, {}],
    }),
    cookieResponse(
      '退出成功，data 为 null。',
      '清除 refresh_token，Max-Age=0，Path=/api/v1/auth，生产环境启用 Secure',
      // OpenAPI 3.0 没有独立的 null 类型，用枚举限制为唯一允许的值。
      { type: 'string', nullable: true, enum: [null] },
    ),
    ApiErrorResponse(HttpStatus.FORBIDDEN, '请求来源不受信任'),
    ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, '退出失败，保留 Cookie 以便重试'),
  )
}

export function ChangePasswordDocs() {
  return applyDecorators(
    ApiOperation({
      summary: '修改初始密码',
      description:
        '使用当前会话的访问凭证，无需刷新 Cookie。成功后所有旧会话失效，当前设备获得新会话和刷新 Cookie。失败时不改写 Cookie。',
    }),
    ApiBearerAuth(),
    tokenResponse('changed'),
    ApiErrorResponse(HttpStatus.BAD_REQUEST, '原密码错误、新旧密码相同或请求参数不符合要求'),
    ApiErrorResponse(HttpStatus.UNAUTHORIZED, '访问凭证或会话无效，请重新登录'),
    ApiErrorResponse(HttpStatus.FORBIDDEN, '请求来源不受信任'),
    ApiErrorResponse(HttpStatus.CONFLICT, '已经完成首次改密'),
    ApiErrorResponse(HttpStatus.PAYLOAD_TOO_LARGE, '请求体过大'),
    ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, '改密失败，未下发刷新凭证'),
  )
}
