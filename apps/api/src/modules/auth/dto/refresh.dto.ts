import { requestBody } from '@/common/validation/request-body.js'
import { z } from 'zod'

export const refreshSchema = requestBody({
  refreshToken: z.string({ error: 'token 失效' }).min(1, { error: 'token 失效' }),
})

export type RefreshDto = z.infer<typeof refreshSchema>

export const refreshClaimsSchema = z.object({
  sub: z.uuid(),
  sessionId: z.uuid(),
  //  JWT ID（JSON Web Token ID） 的简写，表示这张 Token 的唯一编号
  jti: z.uuid(),
  type: z.literal('refresh'),
  exp: z.int().positive(),
})

export type refreshClaims = z.infer<typeof refreshClaimsSchema>
