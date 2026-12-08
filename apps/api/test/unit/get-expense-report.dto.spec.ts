import { getExpenseReportSchema } from '@/modules/expense-reports/dto/get-expense-report.dto.js'

describe('草稿列表查询参数', () => {
  it('省略分页参数时返回数字页码 1、每页 10 条', () => {
    expect(getExpenseReportSchema.parse({})).toStrictEqual({ page: 1, pageSize: 10 })
  })

  it.each([1, 50])('接受每页 %i 条，把分页参数转成数字', (pageSize) => {
    expect(getExpenseReportSchema.parse({ page: '2', pageSize: String(pageSize) })).toStrictEqual({
      page: 2,
      pageSize,
    })
  })

  it('按 Unicode 码点计数，去掉首尾空格后接受 50 字的关键词', () => {
    const keyword = '😀'.repeat(50)
    expect(getExpenseReportSchema.parse({ keyword: ` ${keyword} ` }).keyword).toBe(keyword)
  })

  it('只含空白的关键词可省略筛选', () => {
    expect(getExpenseReportSchema.parse({ keyword: '  ' }).keyword).toBeFalsy()
  })

  it.each([
    { name: '页码为空串', input: { page: '' }, path: ['page'] },
    { name: '页码为零', input: { page: '0' }, path: ['page'] },
    { name: '页码为小数', input: { page: '1.5' }, path: ['page'] },
    { name: '每页超过 50 条', input: { pageSize: '51' }, path: ['pageSize'] },
    {
      name: '分页偏移超出安全整数范围',
      input: { page: String(Number.MAX_SAFE_INTEGER), pageSize: '2' },
      path: ['page'],
    },
    { name: '关键词超过 50 字', input: { keyword: '😀'.repeat(51) }, path: ['keyword'] },
    { name: '未知字段', input: { extra: '1' }, path: [] },
  ])('拒绝$name', ({ input, path }) => {
    const result = getExpenseReportSchema.safeParse(input)
    expect(result.error?.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path })]),
    )
  })
})
