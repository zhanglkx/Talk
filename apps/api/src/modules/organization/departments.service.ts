import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import type { DepartmentModel } from '@/modules/organization/department.model.js'

@Injectable()
export class DepartmentsService {
  constructor(
    @InjectRepository(DepartmentEntity)
    private readonly departments: Repository<DepartmentEntity>,
  ) {}

  findAll(): Promise<DepartmentModel[]> {
    // 主管空缺的部门也要出现在列表中，管理员才能给它指定第一位主管。
    return this.departments
      .createQueryBuilder('department')
      .leftJoin('department.manager', 'manager')
      .select('department.id', 'id')
      .addSelect('department.name', 'name')
      .addSelect('department.managerId', 'managerId')
      .addSelect('manager.userName', 'managerName')
      .orderBy('department.name', 'ASC')
      .getRawMany<DepartmentModel>()
  }
}
