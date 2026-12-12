import { demoDepartments, demoEmployees } from '@/database/seed-data.js'

describe('演示员工资料', () => {
  const employees = Object.values(demoEmployees)

  it('保留 W02 旧草稿对应的申请人身份', () => {
    const originalApplicantId = '019aaf98-f000-7000-8000-000000000001'
    const enabledIds = employees.filter(({ enabled }) => enabled).map(({ id }) => id)
    expect(enabledIds).toContain(originalApplicantId)
  })

  it('至少两人已启用，员工 ID 和登录账号分别唯一，所属部门存在', () => {
    expect(employees.filter(({ enabled }) => enabled).length).toBeGreaterThanOrEqual(2)
    expect(new Set(employees.map(({ id }) => id)).size).toBe(employees.length)
    expect(new Set(employees.map(({ uid }) => uid)).size).toBe(employees.length)
    const departmentIds = new Set(Object.values(demoDepartments).map(({ id }) => id))
    expect(employees.every(({ departmentId }) => departmentIds.has(departmentId))).toBe(true)
  })

  it('静态资料不携带密码或预生成的密码哈希', () => {
    expect(employees.some((row) => 'password' in row || 'passwordHash' in row)).toBe(false)
  })
})
