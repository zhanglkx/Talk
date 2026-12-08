import { describe, expect, it } from 'vitest'
import { formatReportTime, formatYuan } from '@/features/expense-reports/display.ts'

describe('草稿金额和创建时间', () => {
  it('整数分显示为两位小数，支持单据总额上限', () => {
    expect([1, 10, 30, 100_000_000].map(formatYuan)).toEqual(['0.01', '0.10', '0.30', '1000000.00'])
  })

  it('UTC 时间跨过北京时间午夜时显示次日', () => {
    expect(formatReportTime('2026-12-07T16:05:00.000Z')).toBe('2026/12/08 00:05')
  })
})
