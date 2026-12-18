import { describe, expect, it } from 'vitest'
import { newPasswordError, passwordChecks } from '@/auth/password.ts'

describe('首次改密页面的密码提示', () => {
  it.each([7, 8, 32, 33])('按 Unicode 码点判断 %i 位的边界', (length) => {
    const value = 'Aa1🔑' + '字'.repeat(length - 4)
    const valid = length === 8 || length === 32
    expect(passwordChecks(value).every(({ met }) => met)).toBe(valid)
    expect(newPasswordError(value, '旧') === undefined).toBe(valid)
  })

  it.each([
    ['abcd123!', '大写字母'],
    ['ABCD123!', '小写字母'],
    ['Abcd１２３!', '数字'],
    ['Abcd123 ', '特殊字符（标点或符号）'],
  ])('只标出缺失的字符类别（用例 %#）', (value, missing) => {
    expect(
      passwordChecks(value)
        .filter(({ met }) => !met)
        .map(({ label }) => label),
    ).toEqual([missing])
    expect(newPasswordError(value, '旧')).toBeDefined()
  })

  it('空密码和原密码相同分别提示。中文标点有效，首尾空格计入长度', () => {
    const original = ' Aa1。xx '
    expect(newPasswordError('', original)).toBe('请输入新密码')
    expect(newPasswordError(original, original)).toBe('新旧密码不能相同')
    expect(newPasswordError(original, original.trim())).toBeUndefined()
  })
})
