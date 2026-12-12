import { createExpenseTypeSchema } from '@/modules/expense-types/dto/create-expense-type.dto.js'
import { updateExpenseTypeSchema } from '@/modules/expense-types/dto/update-expense-type.dto.js'

describe('报销类型文本', () => {
  it.each([
    { field: 'name', value: '交\u0000通' },
    { field: 'description', value: '出\ud800差' },
  ])('新增和编辑均拒绝无法原样存入数据库的 $field', ({ field, value }) => {
    for (const schema of [createExpenseTypeSchema, updateExpenseTypeSchema]) {
      const result = schema.safeParse({ name: '交通', [field]: value })
      expect(result.error?.issues).toEqual([expect.objectContaining({ path: [field] })])
    }
  })
})
