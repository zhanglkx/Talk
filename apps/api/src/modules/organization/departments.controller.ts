import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common'
import { DepartmentDocs } from '@/modules/organization/departments.openapi.js'
import { DepartmentsService } from '@/modules/organization/departments.service.js'
import {
  createDepartmentSchema,
  type CreateDepartmentDto,
} from '@/modules/organization/DTO/create-department.dto.js'
import { PermissionGuard } from '@/modules/rbac/permission.guard.js'
import { RequirePermission } from '@/modules/rbac/require-permission.decorator.js'

@Controller('departments')
@UseGuards(PermissionGuard)
@DepartmentDocs.common()
export class DepartmentsController {
  constructor(private readonly departmentsService: DepartmentsService) {}

  @Get()
  @RequirePermission('department:read')
  @DepartmentDocs.findAll()
  findAll() {
    return this.departmentsService.findAll()
  }

  @Post()
  @RequirePermission('department:create')
  @DepartmentDocs.create()
  create(@Body({ schema: createDepartmentSchema }) dto: CreateDepartmentDto) {
    return this.departmentsService.create(dto.name)
  }
}
