import { readAdminUid } from '@/database/read-admin-uid.js'

describe('首位管理员登录账号', () => {
  it('按字符串读取账号，保留前导零', () => {
    expect(readAdminUid(['--uid', '00123'])).toBe('00123')
  })

  it('支持等号传值，和登录时一样去掉首尾空白并保留大小写', () => {
    expect(readAdminUid(['--uid=  Emp203\t'])).toBe('Emp203')
  })

  it.each([
    { name: '未传参数', args: [] },
    { name: '空字符串', args: ['--uid', ''] },
    { name: '纯空白', args: ['--uid', '  \t '] },
  ])('拒绝$name', ({ args }) => {
    expect(() => readAdminUid(args)).toThrow(/--uid/)
  })

  it('使用登录账号的 100 字上限，按 Unicode 码点计数', () => {
    const longest = '𠮷'.repeat(100)
    expect(readAdminUid(['--uid', longest])).toBe(longest)
    expect(() => readAdminUid(['--uid', longest + '甲'])).toThrow(/100/)
  })

  it('拒绝重复指定账号，避免默认给最后一个账号授权', () => {
    expect(() => readAdminUid(['--uid', 'first', '--uid=second'])).toThrow(/只能指定一次/)
  })

  it.each([
    { name: '缺少选项值', args: ['--uid'], code: 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE' },
    { name: '未知选项', args: ['--abc', '10001'], code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION' },
    {
      name: '额外的位置参数',
      args: ['--uid', '10001', 'extra'],
      code: 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL',
    },
  ])('拒绝$name', ({ args, code }) => {
    expect(() => readAdminUid(args)).toThrow(expect.objectContaining({ code }))
  })
})
