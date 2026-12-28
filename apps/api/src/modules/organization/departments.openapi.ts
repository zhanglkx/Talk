import { applyDecorators, HttpStatus } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger'
import { ApiErrorResponse, ApiSuccessResponse } from '@/common/openapi/http-responses.js'
import { DepartmentModel } from '@/modules/organization/department.model.js'

export const DepartmentDocs = {
  common: () =>
    applyDecorators(
      ApiBearerAuth(),
      ApiErrorResponse(HttpStatus.UNAUTHORIZED, '请重新登录'),
      ApiErrorResponse(HttpStatus.FORBIDDEN, '请先修改初始密码（40301）或没有操作权限（40302）'),
      ApiErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, '服务器内部错误'),
    ),

  findAll: () =>
    applyDecorators(
      ApiOperation({ summary: '查询部门列表', description: '需要 department:read 权限。' }),
      ApiSuccessResponse(
        HttpStatus.OK,
        [DepartmentModel],
        '按部门名称升序排列，主管空缺时主管 ID 和姓名均为 null',
      ),
    ),

  create: () =>
    applyDecorators(
      ApiOperation({ summary: '新增部门', description: '需要 department:create 权限。' }),
      ApiSuccessResponse(
        HttpStatus.CREATED,
        DepartmentModel,
        '新建的部门，主管 ID 和姓名均为 null',
      ),
      ApiErrorResponse(HttpStatus.BAD_REQUEST, '部门名称不合法或请求体包含未知字段'),
      ApiErrorResponse(HttpStatus.CONFLICT, '部门名称已存在，业务码为 40902'),
      ApiErrorResponse(HttpStatus.PAYLOAD_TOO_LARGE, '请求体过大'),
    ),
}
