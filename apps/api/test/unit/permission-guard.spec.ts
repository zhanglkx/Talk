import 'reflect-metadata'
import { randomUUIDv7 } from 'node:crypto'
import { ExecutionContextHost } from '@nestjs/core/internal'
import { Test } from '@nestjs/testing'
import { PermissionGuard } from '@/modules/rbac/permission.guard.js'
import { PermissionService } from '@/modules/rbac/permission.service.js'
import { RequirePermission } from '@/modules/rbac/require-permission.decorator.js'

class TestController {
  @RequirePermission('expense_type:read')
  list(this: void) {}

  @RequirePermission('expense_type:create')
  create(this: void) {}

  unmarked(this: void) {}
}

describe('权限装饰器与权限守卫', () => {
  const employeeId = randomUUIDv7()
  const hasPermission = vi.fn<PermissionService['hasPermission']>()
  let guard: PermissionGuard

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [PermissionGuard, { provide: PermissionService, useValue: { hasPermission } }],
    }).compile()
    guard = moduleRef.get(PermissionGuard)
    return () => moduleRef.close()
  })

  beforeEach(() => {
    hasPermission.mockReset()
  })

  function context(handler: () => void, verifiedId?: string) {
    // 请求体中的身份由客户端传入，即使给了值也不能用来查权限。
    const request = { employeeId: verifiedId, body: { employeeId: randomUUIDv7() } }
    return new ExecutionContextHost([request], TestController, handler)
  }

  it('用登录守卫确认的身份查询当前方法声明的权限', async () => {
    hasPermission.mockResolvedValue(true)
    const request = context(TestController.prototype.list, employeeId)
    await expect(guard.canActivate(request)).resolves.toBe(true)
    expect(hasPermission).toHaveBeenCalledWith(employeeId, 'expense_type:read')
  })

  it('无新增权限时拒绝访问，并保留业务码 40302', async () => {
    hasPermission.mockResolvedValue(false)
    const request = context(TestController.prototype.create, employeeId)
    await expect(guard.canActivate(request)).rejects.toMatchObject({
      status: 403,
      response: { code: 40302 },
    })
    expect(hasPermission).toHaveBeenCalledWith(employeeId, 'expense_type:create')
  })

  it('漏写权限声明时拒绝访问，不查询权限', async () => {
    const request = context(TestController.prototype.unmarked, employeeId)
    await expect(guard.canActivate(request)).resolves.toBe(false)
    expect(hasPermission).not.toHaveBeenCalled()
  })

  it('只有请求体里的员工身份时不能放行', async () => {
    const request = context(TestController.prototype.create)
    await expect(guard.canActivate(request)).resolves.toBe(false)
    expect(hasPermission).not.toHaveBeenCalled()
  })

  it('查询异常继续交给全局异常过滤器处理', async () => {
    const failure = new Error('查询异常')
    hasPermission.mockRejectedValue(failure)
    const request = context(TestController.prototype.create, employeeId)
    await expect(guard.canActivate(request)).rejects.toBe(failure)
  })
})
