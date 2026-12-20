import type { DataSource } from 'typeorm'
import { initAdmin } from '@/database/init-admin.js'
import { demoAdminUid } from '@/database/seed-data.js'
import { seedDepartments } from '@/database/seed-departments.js'
import { seedEmployeeRoles } from '@/database/seed-employee-roles.js'
import { seedEmployees } from '@/database/seed-employees.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

export function seedDemoData(dataSource: DataSource, password: string) {
  return dataSource.transaction(async (manager) => {
    // 同一 schema 的 Seed 串行执行，避免两个进程同时判断某个员工尚未创建。
    await manager.query(
      "SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext('seed'))",
    )
    const departments = manager.getRepository(DepartmentEntity)
    const employees = manager.getRepository(EmployeeEntity)
    const before = await departments.count()
    const beforeEmployee = await employees.count()

    await seedDepartments(departments)
    await seedEmployees(employees, password)
    await seedEmployeeRoles(manager)
    const adminGranted = await initAdmin(manager, demoAdminUid)

    return {
      before,
      after: await departments.count(),
      beforeEmployee,
      afterEmployee: await employees.count(),
      adminGranted,
    }
  })
}
