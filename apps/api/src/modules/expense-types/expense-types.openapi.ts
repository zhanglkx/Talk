import { applyDecorators, HttpStatus } from '@nestjs/common'
import { ApiOperation } from '@nestjs/swagger'
import { ApiErrorResponse, ApiSuccessResponse } from '@/common/openapi/http-responses.js'
import { ExpenseTypeModel } from '@/modules/expense-types/expense-type.model.js'

export const ExpenseTypeDocs = {
  create: () =>
    applyDecorators(
      ApiOperation({ summary: '新增报销类型' }),
      ApiSuccessResponse(HttpStatus.CREATED, ExpenseTypeModel, '新建的报销类型，默认启用'),
      ApiErrorResponse(HttpStatus.BAD_REQUEST, '请求体校验失败，例如名称为空白或包含未知字段'),
      ApiErrorResponse(HttpStatus.CONFLICT, '已存在同名报销类型（含已停用），业务码为 40901'),
    ),
}
