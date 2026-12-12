import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

// 迁移工具会扫描实体文件，Nest 应用只加载已导入模块通过 forFeature 注册的实体。
// 员工关联了部门，即使只查询员工，TypeORM 也需要同时知道部门的映射。
@Module({
  imports: [TypeOrmModule.forFeature([DepartmentEntity, EmployeeEntity])],
})
export class OrganizationModule {}
