import { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'
import { trimmedText } from '@/common/validation/text.js'

export const getExpenseReportSchema = requestBody({
  // 查询参数到达 HTTP 层时是字符串。先限定十进制数字，避免 Number 把指数或十六进制也当成页码。
  page: z
    .string()
    .regex(/^\d+$/, '页码需为正整数')
    .transform(Number)
    .pipe(z.int().positive({ message: '页码需为正整数' }))
    .default(1),

  pageSize: z
    .string()
    .regex(/^\d+$/, '每页条数需为正整数')
    .transform(Number)
    .pipe(z.int().positive('每页条数需为正整数').max(50, '每页最多 50 条'))
    .default(10),

  keyword: trimmedText(0, 50, '关键字').optional(),
}).refine(({ page, pageSize }) => Number.isSafeInteger((page - 1) * pageSize), {
  path: ['page'],
  error: '页码过大，分页偏移超出安全范围',
})

export type GetExpenseReportDto = z.infer<typeof getExpenseReportSchema>
