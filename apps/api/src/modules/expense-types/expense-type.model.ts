import { ApiProperty } from '@nestjs/swagger'

export class ExpenseTypeModel {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id: string

  @ApiProperty({ type: 'string', maxLength: 20 })
  name: string

  @ApiProperty({ type: 'string', maxLength: 100 })
  description: string

  @ApiProperty({ type: 'boolean' })
  enabled: boolean

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt: string

  @ApiProperty({ type: 'string', format: 'date-time' })
  updatedAt: string
}
