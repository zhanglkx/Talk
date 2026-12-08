import { applyDecorators } from '@nestjs/common'
import { ApiBody, ApiParam, ApiQuery, type SchemaObject } from '@nestjs/swagger'
import { getExpenseReportSchema } from '@/modules/expense-reports/dto/get-expense-report.dto.js'

// Nest 从 @Body({ schema }) 读取 Zod 输入结构，这里只补充整张单的保存方式。
export const createDraftBody = ApiBody({
  description: '填写事由和明细。新建明细使用已启用的报销类型，单据和明细的 ID 由服务端分配。',
})
export const updateDraftBody = ApiBody({
  description:
    '提交完整明细。保留行带原 ID，新增行省略 ID，未提交的旧行将删除。新增或更换类型时须选择启用的类型。',
})
export const draftIdParam = ApiParam({
  name: 'id',
  description: '草稿 ID',
  schema: { type: 'string', format: 'uuid' },
})

// URL 以字符串传输数字。分页参数向调用方展示解析后的整数范围和默认值。
const { page, pageSize } = getExpenseReportSchema.shape
const openApiOutput = { target: 'openapi-3.0', io: 'output' } as const

export const draftListQuery = applyDecorators(
  ApiQuery({
    name: 'page',
    required: false,
    description: '从 1 开始的页码，分页偏移量须在安全整数范围内。',
    schema: page.toJSONSchema(openApiOutput) as SchemaObject,
  }),
  ApiQuery({
    name: 'pageSize',
    required: false,
    description: '每页条数。',
    schema: pageSize.toJSONSchema(openApiOutput) as SchemaObject,
  }),
  ApiQuery({
    name: 'keyword',
    required: false,
    description:
      '按事由作不区分大小写的字面匹配，% 和 _ 是普通字符。去首尾空白后最多 50 个 Unicode 码点，空串表示查询全部本人草稿。',
  }),
)
