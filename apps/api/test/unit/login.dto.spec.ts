import { randomBytes } from 'node:crypto'
import { loginSchema } from '@/modules/auth/dto/login.dto.js'

describe('登录请求体', () => {
  const uid = 'Emp203'
  const password = randomBytes(24).toString('base64url')

  it('去掉账号首尾空白，保留大小写', () => {
    const result = loginSchema.parse({ uid: `  ${uid}\t`, password })
    expect(result.uid).toBe(uid)
  })

  it('原样保留密码首尾空格', () => {
    const original = ` ${password} `
    const result = loginSchema.parse({ uid, password: original })
    // 比较布尔值，避免断言失败时打印密码。
    expect(result.password === original).toBe(true)
  })

  it('允许刚好 100 个 Unicode 码点的账号', () => {
    const longest = '𠮷'.repeat(100)
    expect(loginSchema.safeParse({ uid: longest, password }).success).toBe(true)
  })

  it.each([
    { name: '缺少账号', input: { password }, path: ['uid'] },
    { name: '账号为数字', input: { uid: 123, password }, path: ['uid'] },
    { name: '账号为空字符串', input: { uid: '', password }, path: ['uid'] },
    { name: '账号全为空白', input: { uid: '  \t ', password }, path: ['uid'] },
    { name: '账号超过 100 字', input: { uid: '甲'.repeat(101), password }, path: ['uid'] },
    { name: '账号含空字符', input: { uid: '甲\u0000乙', password }, path: ['uid'] },
    { name: '账号含孤立代理项', input: { uid: '甲\ud800乙', password }, path: ['uid'] },
    { name: '缺少密码', input: { uid }, path: ['password'] },
    { name: '密码为数字', input: { uid, password: 123 }, path: ['password'] },
    { name: '密码为空字符串', input: { uid, password: '' }, path: ['password'] },
    { name: '额外指定员工 ID', input: { uid, password, id: uid }, path: [] },
  ])('拒绝$name', ({ input, path }) => {
    const result = loginSchema.safeParse(input)
    expect(result.error?.issues.map((issue) => issue.path) ?? []).toContainEqual(path)
  })
})
