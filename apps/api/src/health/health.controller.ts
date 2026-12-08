import { Controller, Get, HttpStatus } from '@nestjs/common'
import { ApiSuccessResponse } from '@/common/openapi/http-responses.js'
import { HealthStatusModel } from '@/health/health-status.model.js'

@Controller('health')
export class HealthController {
  @Get()
  @ApiSuccessResponse(HttpStatus.OK, HealthStatusModel, '服务运行正常')
  getHealth(): HealthStatusModel {
    return { status: 'ok' }
  }
}
