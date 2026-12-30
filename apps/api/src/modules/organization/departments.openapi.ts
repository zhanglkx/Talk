import { applyDecorators, HttpStatus } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiParam, PickType } from '@nestjs/swagger'
import { ApiErrorResponse, ApiSuccessResponse } from '@/common/openapi/http-responses.js'
import { DepartmentModel } from '@/modules/organization/department.model.js'

// 改名只返回部门编号和名称，避免生成的前端类型要求接口返回主管信息。
class RenamedDepartmentModel extends PickType(DepartmentModel, ['id', 'name'] as const) {}

const bodyTooLarge = ApiErrorResponse(HttpStatus.PAYLOAD_TOO_LARGE, '请求体过大')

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
      bodyTooLarge,
    ),

  update: () =>
    applyDecorators(
      ApiOperation({ summary: '修改部门名称', description: '需要 department:update 权限。' }),
      ApiParam({ name: 'id', description: '部门编号', schema: { type: 'string', format: 'uuid' } }),
      ApiSuccessResponse(HttpStatus.OK, RenamedDepartmentModel, '部门编号和修改后的名称'),
      ApiErrorResponse(
        HttpStatus.BAD_REQUEST,
        '部门编号、原名称或新名称不合法，或请求体包含未知字段',
      ),
      ApiErrorResponse(HttpStatus.NOT_FOUND, '部门不存在，业务码为 40403'),
      ApiErrorResponse(
        HttpStatus.CONFLICT,
        '新名称已被占用（40902），或原名称已被修改，需刷新后重试（40905）',
      ),
      bodyTooLarge,
    ),
}
