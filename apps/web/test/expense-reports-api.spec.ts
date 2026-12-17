import { afterEach, describe, expect, it, vi } from 'vitest'
import { httpClient } from '@/api/http/client.ts'
import { expenseReportsApi, type ExpenseReportPage } from '@/api/index.ts'

describe('报销草稿业务 API', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('列表透传分页、关键词和取消信号，公共请求选项不能改写查询条件', async () => {
    const page: ExpenseReportPage = { items: [], total: 0, page: 2, pageSize: 5 }
    const get = vi.spyOn(httpClient, 'get').mockResolvedValue(page)
    const query = { page: 2, pageSize: 5, keyword: '交通 & 餐饮' }
    const signal = new AbortController().signal
    const options = { signal, params: { page: 99, applicantId: '无效' } }

    await expect(expenseReportsApi.list(query, options)).resolves.toBe(page)
    expect(get).toHaveBeenLastCalledWith('/expense-reports', { signal, params: query })

    await expenseReportsApi.list()
    expect(get).toHaveBeenLastCalledWith('/expense-reports', { params: {} })
  })

  it('读取详情时编码单据 ID，编辑时保留明细 ID 并提交完整请求体', async () => {
    const options = { signal: new AbortController().signal }
    const get = vi.spyOn(httpClient, 'get').mockResolvedValue({})
    const post = vi.spyOn(httpClient, 'post').mockResolvedValue({})
    const item = { expenseTypeId: 'type-id', amountCents: 10, incurredOn: '2026-12-08' }
    const created = { reason: '交通', items: [item] }
    const updated = { reason: '交通', items: [{ ...item, id: '原有行' }, item] }

    await expenseReportsApi.detail('单/1', options)
    expect(get).toHaveBeenCalledWith('/expense-reports/%E5%8D%95%2F1', options)
    await expenseReportsApi.create(created, options)
    const writeOptions = { ...options, retryOnGuardRejection: true }
    expect(post).toHaveBeenLastCalledWith('/expense-reports', created, writeOptions)
    await expenseReportsApi.update('单/1', updated, options)
    expect(post).toHaveBeenLastCalledWith(
      '/expense-reports/%E5%8D%95%2F1/update',
      updated,
      writeOptions,
    )
  })
})
