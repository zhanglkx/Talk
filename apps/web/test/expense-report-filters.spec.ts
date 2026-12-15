import { describe, expect, it } from 'vitest'
import { createReportFilters } from '@/features/expense-reports/list-filters.ts'

describe('草稿列表筛选条件', () => {
  it('同一次登录可分别恢复前后两次搜索和页码，地址不含事由原文', () => {
    const history = createReportFilters()
    const first = history.save(2, '交通费')
    const second = history.save(1, '住宿费')
    expect(decodeURIComponent(first.toString())).not.toContain('交通费')
    expect(history.read(new URLSearchParams(first.toString()))).toEqual({
      page: 2,
      keyword: '交通费',
    })
    expect(history.read(second)).toEqual({ page: 1, keyword: '住宿费' })
    expect(history.save(1, '').toString()).toBe('')
  })

  it('新登录打开旧地址时只查自己的第一页，也不接受历史地址里的明文搜索词', () => {
    const previous = createReportFilters().save(3, '交通费')
    const current = createReportFilters()
    current.save(2, '住宿费')
    expect(current.read(previous)).toEqual({ page: 1, keyword: '' })
    expect(current.read(new URLSearchParams('keyword=交通费&page=3'))).toEqual({
      page: 1,
      keyword: '',
    })
  })
})
