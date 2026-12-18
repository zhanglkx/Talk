import { z } from 'zod'
import { requestBody } from '@/common/validation/request-body.js'

export const changePasswordSchema = requestBody({
  // 原密码可能不符合新规则，两项密码都保留首尾空格。
  oldPassword: z
    .string({ error: '原密码需为文本' })
    .min(1, { error: '原密码不能为空' })
    .meta({ format: 'password', writeOnly: true, description: '原密码，保留首尾空格。' }),
  newPassword: z
    .string({ error: '新密码需为文本' })
    .min(8, { error: '新密码至少 8 位' })
    .max(32, { error: '新密码最多 32 位' })
    .regex(/[A-Z]/, { error: '至少包含一个英文大写字母' })
    .regex(/[a-z]/, { error: '至少包含一个英文小写字母' })
    .regex(/[0-9]/, { error: '至少包含一个数字' })
    // Unicode 的 P（Punctuation，标点）和 S（Symbol，符号）都算特殊字符，空格不算。
    .regex(/[\p{P}\p{S}]/u, { error: '至少包含一个特殊字符（标点或符号）' })
    .meta({
      format: 'password',
      writeOnly: true,
      description:
        '新密码须与原密码不同，包含英文大写字母、小写字母、数字和标点或符号。保留首尾空格。',
    }),
}).refine(({ oldPassword, newPassword }) => oldPassword !== newPassword, {
  path: ['newPassword'],
  error: '新旧密码不能相同',
})

export type ChangePasswordDto = z.infer<typeof changePasswordSchema>
