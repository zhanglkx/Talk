import { randomUUIDv7 } from 'node:crypto'
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { isUniqueViolation } from '@/common/database/unique-violation.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import type { DepartmentModel } from '@/modules/organization/department.model.js'
import type { UpdateDepartmentDto } from '@/modules/organization/DTO/update-department.dto.js'

const DEPARTMENT_NAME_TAKEN = 40902
const DEPARTMENT_NAME_CHANGED = 40905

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

  async create(name: string): Promise<DepartmentModel> {
    const id = randomUUIDv7()
    try {
      // 两个管理员可能同时新增同名部门，直接由数据库在写入时判重。
      await this.departments.insert({ id, name, managerId: null })
    } catch (error) {
      if (isUniqueViolation(error, 'uq_departments_name')) {
        throw new ConflictException({ code: DEPARTMENT_NAME_TAKEN, message: '部门名称已存在' })
      }
      throw error
    }

    // 主管由单独的任命操作设置，新部门与列表中的空缺状态保持一致。
    return { id, name, managerId: null, managerName: null }
  }

  async update(id: string, dto: UpdateDepartmentDto) {
    const { name, oldName } = dto

    try {
      // 在同一次更新中核对原名，只写名称，避免覆盖其他管理员的改名或主管设置。
      const result = await this.departments.update({ id, name: oldName }, { name })

      // 原名过期也会更新 0 行，只有这时才按编号确认部门是否还在。
      if (result.affected === 0) {
        if (await this.departments.existsBy({ id })) {
          throw new ConflictException({
            code: DEPARTMENT_NAME_CHANGED,
            message: '部门名称已被修改，请刷新后重试',
          })
        }
        throw new NotFoundException({
          code: 40403,
          message: '部门不存在',
        })
      }

      return { id, name }
    } catch (error) {
      // 两个部门同时修改成相同名称时，由数据库唯一约束兜底
      if (isUniqueViolation(error, 'uq_departments_name')) {
        throw new ConflictException({
          code: DEPARTMENT_NAME_TAKEN,
          message: '部门名称已存在',
        })
      }

      // 其他异常继续交给全局异常过滤器处理
      throw error
    }
  }
}
