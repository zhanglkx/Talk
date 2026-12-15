// 列表、详情和编辑页会把筛选条件带回上一页。地址栏只留索引，避免浏览器历史记录保留事由。
export function createReportFilters() {
  const filters = new Map<string, { page: number; keyword: string }>()

  return {
    save(page: number, keyword: string) {
      const params = new URLSearchParams()
      if (!keyword && page === 1) return params
      const key = crypto.randomUUID()
      filters.set(key, { page, keyword })
      params.set('filter', key)
      return params
    },
    read(params: URLSearchParams) {
      // 切换账号后再后退，新的登录没有原来的索引，从自己的第一页开始。
      return filters.get(params.get('filter') ?? '') ?? { page: 1, keyword: '' }
    },
  }
}
