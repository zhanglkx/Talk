import {
  Body,
  Controller,
  Cookies,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { LoginDocs, RefreshDocs } from '@/modules/auth/auth.openapi.js'
import { AuthService } from '@/modules/auth/auth.service.js'
import { loginSchema, type LoginDto } from '@/modules/auth/dto/login.dto.js'
import { Public } from '@/modules/auth/public.decorator.js'

// 登录和续期都会覆盖 Cookie。按浏览器访问的地址校验来源，代理需要保留原始 Host。
function checkOrigin(request: Request) {
  const origin = request.get('origin')
  const protocol = process.env.NODE_ENV === 'production' ? 'https' : request.protocol
  if (origin !== undefined && origin !== `${protocol}://${request.get('host')}`) {
    throw new ForbiddenException('请求来源不受信任')
  }
}

// 只在事务提交后设置 Cookie。页面脚本读不到刷新凭证，查询报销单时也不会携带它。
function setRefreshCookie(response: Response, token: string, expires: Date) {
  response.cookie('refresh_token', token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/v1/auth',
    expires,
  })
}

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
    checkOrigin(request)
    if (!request.is('application/json')) {
      throw new UnsupportedMediaTypeException('登录请求需使用 JSON')
    }

    const { accessToken, refreshToken, refreshTokenExpiresAt } = await this.authService.login(
      dto.uid,
      dto.password,
    )
    setRefreshCookie(response, refreshToken, refreshTokenExpiresAt)
    // passthrough 让 Nest 继续处理返回值。响应拦截器只把访问凭证放进 data。
    return accessToken
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RefreshDocs()
  async refreshToken(
    @Cookies('refresh_token') oldRefreshToken: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!oldRefreshToken) throw new UnauthorizedException('请重新登录')
    checkOrigin(request)

    const { accessToken, refreshToken, refreshTokenExpiresAt } =
      await this.authService.refreshToken(oldRefreshToken)
    setRefreshCookie(response, refreshToken, refreshTokenExpiresAt)
    return accessToken
  }
}
