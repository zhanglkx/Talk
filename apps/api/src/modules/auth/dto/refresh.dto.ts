import { z } from 'zod'

// 刷新接口没有请求体。这里校验的是 Cookie 中的 JWT 验签后得到的内容。
export const refreshClaimsSchema = z.object({
  sub: z.uuid(),
  sessionId: z.uuid(),
  jti: z.uuid(),
  type: z.literal('refresh'),
  exp: z.int().positive(),
})
