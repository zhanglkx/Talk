import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnsupportedMediaTypeException,
  Cookies,
  UnauthorizedException,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { LoginDocs } from '@/modules/auth/auth.openapi.js'
import { AuthService } from '@/modules/auth/auth.service.js'
import { loginSchema, type LoginDto } from '@/modules/auth/dto/login.dto.js'
import { Public } from '@/modules/auth/public.decorator.js'

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @LoginDocs()
  async login(
    @Body({ schema: loginSchema }) dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    // 登录会覆盖浏览器里的刷新凭证。请求带 Origin 时，用页面对外的地址核对来源。
    // 生产环境按 HTTPS 核对。代理转发给 API 时需要保留浏览器请求的 Host。
    // 这是一种防范 CSRF（跨站请求伪造）的措施。
    const production = process.env.NODE_ENV === 'production'
    const origin = request.get('origin')
    const protocol = production ? 'https' : request.protocol
    if (origin !== undefined && origin !== `${protocol}://${request.get('host')}`) {
      throw new ForbiddenException('请求来源不受信任')
    }
    if (!request.is('application/json')) {
      throw new UnsupportedMediaTypeException('登录请求需使用 JSON')
    }

    const { accessToken, refreshToken, refreshTokenExpiresAt } = await this.authService.login(
      dto.uid,
      dto.password,
    )
    // 登录事务已提交。HttpOnly 让浏览器保管刷新凭证，页面脚本读不到它的值。
    // Path 限定了浏览器携带 Cookie 的请求路径，查询报销单时无需发送刷新凭证。
    response.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      sameSite: 'strict',
      secure: production,
      path: '/api/v1/auth',
      expires: refreshTokenExpiresAt,
    })
    // passthrough 让 Nest 继续处理返回值。响应拦截器会把这里返回的内容放进 data。
    return accessToken
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  async refreshToken(
    @Cookies('refresh_token') oldRefreshToken: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!oldRefreshToken) {
      throw new UnauthorizedException('请重新登录')
    }

    // 登录会覆盖浏览器里的刷新凭证。请求带 Origin 时，用页面对外的地址核对来源。
    // 生产环境按 HTTPS 核对。代理转发给 API 时需要保留浏览器请求的 Host。
    // 这是一种防范 CSRF（跨站请求伪造）的措施。
    const production = process.env.NODE_ENV === 'production'
    const origin = request.get('origin')
    const protocol = production ? 'https' : request.protocol
    if (origin !== undefined && origin !== `${protocol}://${request.get('host')}`) {
      throw new ForbiddenException('请求来源不受信任')
    }

    const { accessToken, refreshToken, refreshTokenExpiresAt } =
      await this.authService.refreshToken(oldRefreshToken)

    // 登录事务已提交。HttpOnly 让浏览器保管刷新凭证，页面脚本读不到它的值。
    // Path 限定了浏览器携带 Cookie 的请求路径，查询报销单时无需发送刷新凭证。
    response.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      sameSite: 'strict',
      secure: production,
      path: '/api/v1/auth',
      expires: refreshTokenExpiresAt,
    })

    return accessToken
  }
}
