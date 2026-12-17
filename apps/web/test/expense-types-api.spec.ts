import { afterEach, describe, expect, it, vi } from 'vitest'
import { httpClient } from '@/api/http/client.ts'
import { expenseTypesApi } from '@/api/index.ts'

describe('报销类型业务 API 的请求方法与路径', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('编辑用 POST /expense-types/:id/update，并原样传递请求体和选项', async () => {
    const post = vi.spyOn(httpClient, 'post').mockResolvedValue({})
    const controller = new AbortController()
    const input = { description: '市内出行' }

    await expenseTypesApi.update('id/虚构', input, { signal: controller.signal })

    expect(post).toHaveBeenCalledWith('/expense-types/id%2F%E8%99%9A%E6%9E%84/update', input, {
      signal: controller.signal,
      retryOnGuardRejection: true,
    })
  })
})
