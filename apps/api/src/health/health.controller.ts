import { Controller, Get, HttpStatus } from '@nestjs/common'
import { ApiSuccessResponse } from '@/common/openapi/http-responses.js'
import { HealthStatusModel } from '@/health/health-status.model.js'

@Controller('health')
export class HealthController {
  @Get()
  @ApiSuccessResponse(HttpStatus.OK, HealthStatusModel, '服务运行正常')
  getHealth(): HealthStatusModel {
    // 顶栏用它确认 HTTP 服务可访问。这里没有执行 SQL，无法据此判断数据库当前是否可用。
    return { status: 'ok' }
  }
}
