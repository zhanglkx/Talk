import { ApiProperty } from '@nestjs/swagger'

export class HealthStatusModel {
  @ApiProperty({ type: 'string', enum: ['ok'] })
  status: 'ok'
}
