import { HttpException, HttpStatus } from '@nestjs/common'
import type { NextFunction, Request } from 'express'
import type { ResponseWithRequestId } from '@/common/request-context.js'

// 在解析请求体之前生成 ID，后续成功响应和异常过滤器都能使用响应头里的同一个值。
export function httpMethodMiddleware(
  _req: Request,
  res: ResponseWithRequestId,
  next: NextFunction,
) {
  const allowMethods = ['GET', 'POST', 'HEAD', 'OPTIONS']

  const currendMethod = _req.method
  if (!allowMethods.includes(currendMethod)) {
    // 拒绝请求的同时，告诉调用方“这个接口能用哪些方法”。
    res.setHeader('Allow', allowMethods.join(', '))
    throw new HttpException('请求方法不支持', HttpStatus.METHOD_NOT_ALLOWED)
  }

  next()
}
