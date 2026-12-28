import { createDepartmentSchema } from '@/modules/organization/DTO/create-department.dto.js'

describe('新增部门请求体', () => {
  // 部门名按数据库的字符数限制校验，首尾空白不占用名额。
  it.each([1, 21, 100])('允许去掉首尾空白后为 %i 字的部门名', (length) => {
    const name = '𠮷'.repeat(length)
    expect(createDepartmentSchema.parse({ name: ` ${name}\t` })).toEqual({ name })
  })

  it.each([{}, { name: ' \t' }, { name: '甲'.repeat(101) }])(
    '名称缺失、全空白或超长时定位到 name（用例 %#）',
    (input) => {
      const result = createDepartmentSchema.safeParse(input)
      expect(result.error?.issues).toContainEqual(expect.objectContaining({ path: ['name'] }))
    },
  )

  it('创建部门时不能顺便指定主管', () => {
    const result = createDepartmentSchema.safeParse({ name: '技术部', managerId: null })
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({ code: 'unrecognized_keys' }),
    )
  })
})
