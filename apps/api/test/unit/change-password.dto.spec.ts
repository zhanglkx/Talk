import { changePasswordSchema } from '@/modules/auth/dto/change-password.dto.js'

describe('首次改密请求体', () => {
  // 初始密码可能不符合新规则。只用合成输入，断言失败时不打印密码。
  const oldPassword = ' x '
  const newPassword = 'Aa1!'.repeat(2)

  it.each([8, 32])('仅提交两项密码时接受 %i 位合规新密码', (length) => {
    const result = changePasswordSchema.safeParse({
      oldPassword,
      newPassword: newPassword.repeat(length / 8),
    })
    expect(result.success).toBe(true)
  })

  it.each([
    { length: 7, accepted: false },
    { length: 8, accepted: true },
    { length: 32, accepted: true },
    { length: 33, accepted: false },
  ])('含一个表情符号时按 Unicode 码点计算 $length 位的长度', ({ length, accepted }) => {
    const value = 'Aa1🔑' + 'x'.repeat(length - 4)
    expect(changePasswordSchema.safeParse({ oldPassword, newPassword: value }).success).toBe(
      accepted,
    )
  })

  it('中文标点可以充当特殊字符', () => {
    const value = newPassword.replaceAll('!', '。')
    expect(changePasswordSchema.safeParse({ oldPassword, newPassword: value }).success).toBe(true)
  })

  it('两项密码都保留首尾空格', () => {
    const original = ` ${newPassword} `
    const result = changePasswordSchema.safeParse({ oldPassword, newPassword: original })
    expect(result.data?.oldPassword === oldPassword).toBe(true)
    expect(result.data?.newPassword === original).toBe(true)
  })

  it('两次输入相同时，将错误定位到新密码字段', () => {
    const result = changePasswordSchema.safeParse({ oldPassword: newPassword, newPassword })
    expect(result.error?.issues.map(({ path, message }) => ({ path, message }))).toEqual([
      { path: ['newPassword'], message: '新旧密码不能相同' },
    ])
  })

  it.each([
    { name: '缺少原密码', input: { newPassword }, field: 'oldPassword' },
    { name: '原密码为空', input: { oldPassword: '', newPassword }, field: 'oldPassword' },
    { name: '原密码为数字', input: { oldPassword: 123, newPassword }, field: 'oldPassword' },
    { name: '缺少新密码', input: { oldPassword }, field: 'newPassword' },
    { name: '新密码为数字', input: { oldPassword, newPassword: 123 }, field: 'newPassword' },
  ])('$name 时定位到对应字段', ({ input, field }) => {
    const result = changePasswordSchema.safeParse(input)
    expect(result.error?.issues.map((issue) => issue.path) ?? []).toContainEqual([field])
  })

  it.each([
    { name: '只有 7 位', value: newPassword.slice(0, 7) },
    { name: '达到 33 位', value: newPassword.repeat(4) + 'a' },
    { name: '缺少英文大写字母', value: newPassword.toLowerCase() },
    { name: '缺少英文小写字母', value: newPassword.toUpperCase() },
    { name: '缺少数字', value: newPassword.replaceAll('1', 'a') },
    { name: '缺少特殊字符', value: newPassword.replaceAll('!', 'a') },
    { name: '用空格代替特殊字符', value: newPassword.replaceAll('!', ' ') },
    { name: '用汉字代替特殊字符', value: newPassword.replaceAll('!', '字') },
  ])('新密码$name 时定位到新密码字段', ({ value }) => {
    const result = changePasswordSchema.safeParse({ oldPassword, newPassword: value })
    // 其他字段报错不能代替新密码校验。
    expect(result.error?.issues.map((issue) => issue.path) ?? []).toContainEqual(['newPassword'])
  })

  it.each(['newPasswordConfirm', 'employeeId', 'sessionId'])('拒绝额外字段 %s', (field) => {
    const result = changePasswordSchema.safeParse({
      oldPassword,
      newPassword,
      [field]: newPassword,
    })
    expect(result.error?.issues.map((issue) => issue.code) ?? []).toContain('unrecognized_keys')
  })
})
