import dataSource from '@/database/data-source.js'
import { seedDepartments } from '@/database/seed-departments.js'
import { seedEmployees } from '@/database/seed-employees.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

async function seed() {
  // 防止直接运行脚本时误写开发库。测试模式下，连接配置只允许访问本机的 expense_test。
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('演示数据只写入本机 expense_test，请使用 seed:test 命令')
  }

  // 脚本独立运行，没有启动 NestJS，需要自己建立连接池并加载实体信息。
  await dataSource.initialize()
  try {
    // TypeORM 根据 DepartmentEntity 的表映射，返回专门操作 departments 表的 Repository。
    const repository = dataSource.getRepository(DepartmentEntity)

    // 前后两次计数只用于对比结果。即使表里已有数据，也可能还缺几个演示部门。
    const before = await repository.count()

    await seedDepartments(repository)

    const after = await repository.count()

    const repositoryEmployee = dataSource.getRepository(EmployeeEntity)

    // 前后两次计数只用于对比结果。即使表里已有数据，也可能还缺几个演示部门。
    const beforeEmployee = await repositoryEmployee.count()

    await seedEmployees(repositoryEmployee)

    const afterEmployee = await repositoryEmployee.count()
    console.log(`初始化前有 ${before} 个部门，初始化后有 ${after} 个部门`)
    console.log(`初始化前有 ${beforeEmployee} 个员工，初始化后有 ${afterEmployee} 个员工`)
  } finally {
    // 即使查询或写入失败也要关闭连接池。让错误继续向外抛出，避免脚本误报成功。
    await dataSource.destroy()
  }
}

await seed()
