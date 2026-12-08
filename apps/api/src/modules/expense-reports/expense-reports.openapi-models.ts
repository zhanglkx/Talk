import { ApiProperty } from '@nestjs/swagger'

class ExpenseReportItemTypeModel {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id: string

  @ApiProperty({ type: 'string', description: '报销类型的当前名称' })
  name: string

  @ApiProperty({ type: 'boolean' })
  enabled: boolean
}

class ExpenseReportItemModel {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id: string

  @ApiProperty({ type: ExpenseReportItemTypeModel })
  expenseType: ExpenseReportItemTypeModel

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 5_000_000, description: '金额（分）' })
  amountCents: number

  @ApiProperty({ type: 'string', format: 'date' })
  incurredOn: string

  @ApiProperty({ type: 'string', maxLength: 100, description: '未填写说明时返回空字符串' })
  description: string
}

class ExpenseReportSummaryModel {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id: string

  @ApiProperty({ type: 'string', minLength: 1, maxLength: 50 })
  reason: string

  @ApiProperty({ type: 'string', enum: ['draft'] })
  status: 'draft'

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 100_000_000, description: '总额（分）' })
  totalCents: number

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt: string

  @ApiProperty({ type: 'string', format: 'date-time' })
  updatedAt: string
}

export class ExpenseReportDetailModel extends ExpenseReportSummaryModel {
  @ApiProperty({ type: [ExpenseReportItemModel], minItems: 1, maxItems: 20 })
  items: ExpenseReportItemModel[]
}

export class ExpenseReportPageModel {
  @ApiProperty({ type: [ExpenseReportSummaryModel] })
  items: ExpenseReportSummaryModel[]

  @ApiProperty({ type: 'integer', minimum: 0, description: '符合筛选条件的草稿总数' })
  total: number

  @ApiProperty({ type: 'integer', minimum: 1 })
  page: number

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 50 })
  pageSize: number
}
