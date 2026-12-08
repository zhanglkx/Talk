import { applyDecorators, HttpStatus } from '@nestjs/common'
import { ApiOperation, ApiParam } from '@nestjs/swagger'
import { ApiErrorResponse, ApiSuccessResponse } from '@/common/openapi/http-responses.js'
import { ExpenseTypeModel } from '@/modules/expense-types/expense-type.model.js'

const typeId = ApiParam({
  name: 'id',
  description: '报销类型 ID',
  schema: { type: 'string', format: 'uuid' },
})
const invalidId = ApiErrorResponse(HttpStatus.BAD_REQUEST, '报销类型 ID 格式有误')
const notFound = ApiErrorResponse(HttpStatus.NOT_FOUND, '报销类型不存在，业务码为 40401')
const nameTaken = ApiErrorResponse(
  HttpStatus.CONFLICT,
  '已存在同名报销类型（含已停用），业务码为 40901',
)
const bodyTooLarge = ApiErrorResponse(HttpStatus.PAYLOAD_TOO_LARGE, '请求体过大')

export const ExpenseTypeDocs = {
  common: () => ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, '服务器内部错误'),

  findAll: () =>
    applyDecorators(
      ApiOperation({ summary: '查看报销类型列表' }),
      ApiSuccessResponse(HttpStatus.OK, [ExpenseTypeModel], '报销类型列表，包含已停用的类型'),
    ),

  create: () =>
    applyDecorators(
      ApiOperation({ summary: '新增报销类型' }),
      ApiSuccessResponse(HttpStatus.CREATED, ExpenseTypeModel, '新建的报销类型，默认启用'),
      ApiErrorResponse(HttpStatus.BAD_REQUEST, '请求体校验失败，例如名称为空白或包含未知字段'),
      nameTaken,
      bodyTooLarge,
    ),

  update: () =>
    applyDecorators(
      ApiOperation({ summary: '修改报销类型' }),
      typeId,
      ApiSuccessResponse(HttpStatus.OK, ExpenseTypeModel, '修改后的报销类型'),
      ApiErrorResponse(HttpStatus.BAD_REQUEST, '报销类型 ID 或请求体不符合要求'),
      notFound,
      nameTaken,
      bodyTooLarge,
    ),

  disable: () =>
    applyDecorators(
      ApiOperation({ summary: '停用报销类型' }),
      typeId,
      ApiSuccessResponse(HttpStatus.OK, ExpenseTypeModel, '已停用的报销类型，重复停用返回当前记录'),
      invalidId,
      notFound,
    ),

  enable: () =>
    applyDecorators(
      ApiOperation({ summary: '启用报销类型' }),
      typeId,
      ApiSuccessResponse(HttpStatus.OK, ExpenseTypeModel, '已启用的报销类型，重复启用返回当前记录'),
      invalidId,
      notFound,
    ),
}
