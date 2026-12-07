import { createExpenseReportSchema } from '@/modules/expense-reports/dto/create-expense-report.dto.js'
import { updateExpenseReportSchema } from '@/modules/expense-reports/dto/update-expense-report.dto.js'

const id = '019ad890-0000-7000-8000-000000000001'
const item = { expenseTypeId: id, amountCents: 1, incurredOn: '2026-12-07' }
const body = { reason: '出差', items: [item] }

describe('编辑草稿请求体', () => {
  it('接受带 ID 的原有行和省略 ID 的新增行，并整理字段', () => {
    expect(
      updateExpenseReportSchema.parse({ reason: ' 出差 ', items: [{ ...item, id }, item] }),
    ).toStrictEqual({
      reason: '出差',
      items: [
        { ...item, id, description: '' },
        { ...item, description: '' },
      ],
    })
  })

  it.each([
    { name: '缺少事由', input: { items: [item] }, path: ['reason'] },
    { name: '没有明细', input: { ...body, items: [] }, path: ['items'] },
    {
      name: '超过 20 条明细',
      input: { ...body, items: Array.from({ length: 21 }, () => item) },
      path: ['items'],
    },
    {
      name: '明细 ID 非法',
      input: { ...body, items: [{ ...item, id: 'invalid' }] },
      path: ['items', 0, 'id'],
    },
    {
      name: '金额越界',
      input: { ...body, items: [{ ...item, amountCents: 5_000_001 }] },
      path: ['items', 0, 'amountCents'],
    },
    { name: '传入总额', input: { ...body, totalCents: 1 }, path: [] },
    {
      name: '明细传入位置',
      input: { ...body, items: [{ ...item, position: 1 }] },
      path: ['items', 0],
    },
  ])('拒绝$name并定位字段', ({ input, path }) => {
    const result = updateExpenseReportSchema.safeParse(input)
    expect(result.error?.issues).toEqual([expect.objectContaining({ path })])
  })

  it('新建请求仍拒绝客户端指定明细 ID', () => {
    expect(createExpenseReportSchema.safeParse({ ...body, items: [{ ...item, id }] }).success).toBe(
      false,
    )
  })
})
