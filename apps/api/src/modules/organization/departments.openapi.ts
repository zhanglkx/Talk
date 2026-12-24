import { applyDecorators, HttpStatus } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger'
import { ApiErrorResponse, ApiSuccessResponse } from '@/common/openapi/http-responses.js'
import { DepartmentModel } from '@/modules/organization/department.model.js'

export const DepartmentDocs = {
  findAll: () =>
    applyDecorators(
      ApiBearerAuth(),
      ApiOperation({ summary: '查询部门列表', description: '需要 department:read 权限。' }),
      ApiSuccessResponse(
        HttpStatus.OK,
        [DepartmentModel],
        '按部门名称升序排列，主管空缺时主管 ID 和姓名均为 null',
      ),
      ApiErrorResponse(HttpStatus.UNAUTHORIZED, '请重新登录'),
      ApiErrorResponse(HttpStatus.FORBIDDEN, '请先修改初始密码（40301）或没有操作权限（40302）'),
      ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, '服务器内部错误'),
    ),
}
