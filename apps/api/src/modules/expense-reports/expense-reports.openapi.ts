import { applyDecorators, HttpStatus } from '@nestjs/common'
import { ApiOperation } from '@nestjs/swagger'
import { ApiErrorResponse, ApiSuccessResponse } from '@/common/openapi/http-responses.js'
import {
  createDraftBody,
  draftIdParam,
  draftListQuery,
  updateDraftBody,
} from '@/modules/expense-reports/expense-reports.openapi-input.js'
import {
  ExpenseReportDetailModel,
  ExpenseReportPageModel,
} from '@/modules/expense-reports/expense-reports.openapi-models.js'

const draftNotFound = ApiErrorResponse(HttpStatus.NOT_FOUND, '找不到本人的草稿，业务码为 40402')
const bodyTooLarge = ApiErrorResponse(HttpStatus.PAYLOAD_TOO_LARGE, '请求体过大')

export const ExpenseReportDocs = {
  common: () =>
    applyDecorators(
      ApiErrorResponse(HttpStatus.BAD_REQUEST, '参数或业务校验失败'),
      ApiErrorResponse(HttpStatus.UNAUTHORIZED, '缺少申请人身份'),
      ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, '服务器内部错误'),
    ),

  create: () =>
    applyDecorators(
      ApiOperation({ summary: '新建报销草稿' }),
      createDraftBody,
      ApiSuccessResponse(HttpStatus.CREATED, ExpenseReportDetailModel, '新建后的草稿详情'),
      bodyTooLarge,
    ),

  findOne: () =>
    applyDecorators(
      ApiOperation({ summary: '查看本人草稿详情' }),
      draftIdParam,
      ApiSuccessResponse(HttpStatus.OK, ExpenseReportDetailModel, '草稿详情'),
      draftNotFound,
    ),

  update: () =>
    applyDecorators(
      ApiOperation({ summary: '保存整张报销草稿' }),
      draftIdParam,
      updateDraftBody,
      ApiSuccessResponse(HttpStatus.OK, ExpenseReportDetailModel, '保存后的草稿详情'),
      draftNotFound,
      bodyTooLarge,
    ),

  findAll: () =>
    applyDecorators(
      ApiOperation({ summary: '分页查询本人的报销草稿' }),
      draftListQuery,
      ApiSuccessResponse(HttpStatus.OK, ExpenseReportPageModel, '草稿列表和筛选后的总条数'),
    ),
}
