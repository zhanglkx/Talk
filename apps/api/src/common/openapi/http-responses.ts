import { applyDecorators, HttpStatus, type Type } from '@nestjs/common'
import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  getSchemaPath,
} from '@nestjs/swagger'
import type { FieldError } from '@/common/field-error.js'

const requestId = { type: 'string', format: 'uuid' } as const
const headers = {
  'X-Request-Id': { description: '与响应体中的 requestId 相同', required: true, schema: requestId },
}

class FieldErrorModel implements FieldError {
  @ApiProperty({
    type: 'array',
    minItems: 1,
    items: {
      oneOf: [
        { type: 'string', minLength: 1 },
        { type: 'integer', minimum: 0 },
      ],
    },
    example: ['items', 0, 'amountCents'],
  })
  path: (string | number)[]

  @ApiProperty({ type: 'string' })
  message: string
}

class ErrorResponseModel {
  @ApiProperty({ type: 'integer' })
  code: number

  @ApiProperty({ type: 'string' })
  message: string

  @ApiProperty(requestId)
  requestId: string

  @ApiPropertyOptional({ type: [FieldErrorModel], minItems: 1 })
  fieldErrors?: FieldErrorModel[]
}

// 成功响应由 SuccessResponseInterceptor 包一层，业务模块只提供 data 的模型。
export function ApiSuccessResponse(
  status: HttpStatus.OK | HttpStatus.CREATED,
  dataModel: Type<unknown> | [Type<unknown>],
  description: string,
) {
  const isArray = Array.isArray(dataModel)
  const model = isArray ? dataModel[0] : dataModel
  const modelRef = { $ref: getSchemaPath(model) }
  return applyDecorators(
    ApiExtraModels(model),
    ApiResponse({
      status,
      description,
      headers,
      schema: {
        type: 'object',
        required: ['data', 'requestId'],
        properties: { data: isArray ? { type: 'array', items: modelRef } : modelRef, requestId },
      },
    }),
  )
}

export function ApiErrorResponse(status: HttpStatus, description: string) {
  return ApiResponse({ status, description, headers, type: ErrorResponseModel })
}
