import { Controller, Get, UseGuards } from '@nestjs/common'
import { DepartmentDocs } from '@/modules/organization/departments.openapi.js'
import { DepartmentsService } from '@/modules/organization/departments.service.js'
import { PermissionGuard } from '@/modules/rbac/permission.guard.js'
import { RequirePermission } from '@/modules/rbac/require-permission.decorator.js'

@Controller('departments')
@UseGuards(PermissionGuard)
export class DepartmentsController {
  constructor(private readonly departmentsService: DepartmentsService) {}

  @Get()
  @RequirePermission('department:read')
  @DepartmentDocs.findAll()
  findAll() {
    return this.departmentsService.findAll()
  }
}
