import { QueryFailedError } from 'typeorm'
import { getSqlState } from '@/common/database/sql-state.js'
import dataSource from '@/database/data-source.js'
import { readSeedPassword } from '@/database/read-seed-password.js'
import { seedDepartments } from '@/database/seed-departments.js'
import { seedEmployees } from '@/database/seed-employees.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

async function seed() {
  // 防止直接运行脚本时误写开发库。测试模式下，连接配置只允许访问本机的 expense_test。
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('演示数据只写入本机 expense_test，请使用 seed:test 命令')
  }

  // 输入取消时直接退出，避免先写入部门或占用数据库连接。
  const password = await readSeedPassword()
  await dataSource.initialize()
  try {
    const result = await dataSource.transaction(async (manager) => {
      // TypeORM 根据 DepartmentEntity 的表映射，返回专门操作 departments 表的 Repository。
      const repository = manager.getRepository(DepartmentEntity)
      // 前后两次计数只用于对比结果。即使表里已有数据，也可能还缺几个演示部门。
      const before = await repository.count()

      await seedDepartments(repository)

      const after = await repository.count()

      const repositoryEmployee = manager.getRepository(EmployeeEntity)

      const beforeEmployee = await repositoryEmployee.count()

      await seedEmployees(repositoryEmployee, password)

      const afterEmployee = await repositoryEmployee.count()

      return { before, after, beforeEmployee, afterEmployee }
    })

    console.log('🚀日志=====', { result })
  } finally {
    // 即使查询或写入失败也要关闭连接池。让错误继续向外抛出，避免脚本误报成功。
    await dataSource.destroy()
  }
}

try {
  await seed()
} catch (error) {
  // TypeORM 的原始异常可能包含带密码哈希的 SQL 参数。
  if (error instanceof QueryFailedError) {
    const code = getSqlState(error)
    console.error(code ? `初始化失败，数据库错误码 ${code}` : '初始化失败，数据库写入异常')
  } else {
    console.error(error instanceof Error ? error.message : '初始化失败')
  }
  process.exitCode = 1
}
