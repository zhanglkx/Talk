import { demoDepartments, demoEmployees } from '@/database/seed-data.js'

describe('演示员工资料', () => {
  const employees = Object.values(demoEmployees)

  it('扩充后保留 W02 申请人和第二名演示员工的原有身份', () => {
    expect(demoEmployees.alice).toMatchObject({
      id: '019aaf98-f000-7000-8000-000000000001',
      uid: 'alice',
      departmentId: demoDepartments.engineering.id,
      enabled: true,
    })
    expect(demoEmployees.bob).toMatchObject({
      id: '019aaf98-f000-7000-8000-000000000202',
      uid: 'bob',
      departmentId: demoDepartments.marketing.id,
      enabled: true,
    })
  })

  it('50 名员工的 ID 和登录账号分别唯一，资料可以按登录账号取得', () => {
    expect(employees).toHaveLength(50)
    expect(new Set(employees.map(({ id }) => id)).size).toBe(employees.length)
    expect(new Set(employees.map(({ uid }) => uid)).size).toBe(employees.length)
    for (const employee of employees) {
      expect(demoEmployees[employee.uid]).toBe(employee)
      expect(employee.userName.trim()).not.toBe('')
    }
  })

  it('手写和批量生成的演示员工都从待改密状态开始', () => {
    for (const employee of employees) {
      expect(employee.hasChangedInitialPassword).toBe(false)
    }
  })

  it('研发、市场、财务和行政分别有 20、15、8、7 人', () => {
    const byDepartment = Object.groupBy(employees, ({ departmentId }) => departmentId)
    expect(byDepartment[demoDepartments.engineering.id]).toHaveLength(20)
    expect(byDepartment[demoDepartments.marketing.id]).toHaveLength(15)
    expect(byDepartment[demoDepartments.finance.id]).toHaveLength(8)
    expect(byDepartment[demoDepartments.administration.id]).toHaveLength(7)
  })

  it('财务部至少预留两名启用员工，供后续分配财务角色', () => {
    const finance = employees.filter(
      ({ enabled, departmentId }) => enabled && departmentId === demoDepartments.finance.id,
    )
    expect(finance.length).toBeGreaterThanOrEqual(2)
  })

  it('重新加载演示数据时，每个登录账号仍绑定原来的员工 ID', async () => {
    // 模拟另一次独立启动，避免模块缓存掩盖随机生成 ID 的问题。
    vi.resetModules()
    const reloaded = await import('@/database/seed-data.js')
    const ids = employees.map(({ id, uid }) => [uid, id] as const)
    const nextIds = Object.values(reloaded.demoEmployees).map(({ id, uid }) => [uid, id] as const)
    expect(new Map(nextIds)).toEqual(new Map(ids))
  })

  it('静态资料不携带密码或预生成的密码哈希', () => {
    expect(employees.some((row) => 'password' in row || 'passwordHash' in row)).toBe(false)
  })
})
