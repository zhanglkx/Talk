import { HttpException, HttpStatus } from '@nestjs/common'
import type { NextFunction, Request } from 'express'
import type { ResponseWithRequestId } from '@/common/request-context.js'

const allowedMethods = ['GET', 'POST', 'HEAD', 'OPTIONS']

// 在路由匹配前统一检查方法。这样即使路径不存在，禁用的方法也会返回 405。
// HEAD 和 OPTIONS 交给后续路由处理，业务接口只声明 GET 和 POST。
export function httpMethodMiddleware(req: Request, res: ResponseWithRequestId, next: NextFunction) {
  if (!allowedMethods.includes(req.method)) {
    res.setHeader('Allow', allowedMethods.join(', '))
    throw new HttpException('请求方法不支持', HttpStatus.METHOD_NOT_ALLOWED)
  }

  next()
}
