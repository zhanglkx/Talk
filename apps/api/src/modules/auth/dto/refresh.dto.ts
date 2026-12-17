import { z } from 'zod'

// 刷新接口没有请求体。这里校验的是 Cookie 中的 JWT 验签后得到的内容。
export const refreshClaimsSchema = z.object({
  sub: z.uuid(),
  sessionId: z.uuid(),
  // JWT ID，是每个 Token 的唯一编号，属于 JWT 标准字段。
  jti: z.uuid(),
  type: z.literal('refresh'),
  exp: z.int().positive(),
})
