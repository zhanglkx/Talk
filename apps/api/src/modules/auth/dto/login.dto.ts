import { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'
import { trimmedText } from '@/common/validation/text.js'

export const loginSchema = requestBody({
  uid: trimmedText(1, 100, '登录账号'),
  password: z.string({ error: '密码需为文本' }).min(1, { error: '密码不能为空' }),
})

export type LoginDto = z.infer<typeof loginSchema>
