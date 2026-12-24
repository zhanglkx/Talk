import { ApiProperty } from '@nestjs/swagger'

export class DepartmentModel {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id: string

  @ApiProperty({ type: 'string', maxLength: 100 })
  name: string

  @ApiProperty({ type: 'string', format: 'uuid', nullable: true })
  managerId: string | null

  @ApiProperty({ type: 'string', maxLength: 100, nullable: true })
  managerName: string | null
}
