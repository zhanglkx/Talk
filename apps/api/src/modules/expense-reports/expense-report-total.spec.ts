import { sumExpenseReportCents } from '@/modules/expense-reports/expense-report-total.js'

describe('汇总草稿明细金额', () => {
  it('将 10 分和 20 分合计为 30 分', () => {
    expect(sumExpenseReportCents([{ amountCents: 10 }, { amountCents: 20 }])).toBe(30)
  })

  it('可汇总 20 条达到单条金额上限的明细', () => {
    const items = Array.from({ length: 20 }, () => ({ amountCents: 5_000_000 }))

    expect(sumExpenseReportCents(items)).toBe(100_000_000)
  })
})
