import { isValidExpenseDate } from '@/modules/expense-reports/expense-report-date.js'

describe('费用日期按北京时间校验', () => {
  it.each([
    { boundary: '当天', incurredOn: '2026-12-01', valid: true },
    { boundary: '前 90 天', incurredOn: '2026-09-02', valid: true },
    { boundary: '明天', incurredOn: '2026-12-02', valid: false },
    { boundary: '前 91 天', incurredOn: '2026-09-01', valid: false },
  ])('北京时间刚过零点时，$boundary（$incurredOn）的有效性为 $valid', ({ incurredOn, valid }) => {
    // 此时 UTC 日期仍是 11 月 30 日，按 UTC 取当天会把边界移早一天。
    const now = new Date('2026-12-01T00:01:00+08:00')

    expect(isValidExpenseDate(incurredOn, now)).toBe(valid)
  })

  it('拒绝非闰年日历上不存在的 2 月 29 日', () => {
    const now = new Date('2026-03-01T00:01:00+08:00')

    expect(isValidExpenseDate('2026-02-29', now)).toBe(false)
  })

  it('接受闰年的 2 月 29 日', () => {
    const now = new Date('2024-03-01T00:01:00+08:00')

    expect(isValidExpenseDate('2024-02-29', now)).toBe(true)
  })
})
