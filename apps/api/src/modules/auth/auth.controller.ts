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
import type { CookieOptions, Request, Response } from 'express'
import {
  ChangePasswordDocs,
  LoginDocs,
  LogoutDocs,
  RefreshDocs,
} from '@/modules/auth/auth.openapi.js'
import { AuthService } from '@/modules/auth/auth.service.js'
import { loginSchema, type LoginDto } from '@/modules/auth/dto/login.dto.js'
import { Public } from '@/modules/auth/public.decorator.js'
import {
  type ChangePasswordDto,
  changePasswordSchema,
} from '@/modules/auth/dto/change-password.dto.js'
import { type AuthRequest } from '@/common/request-context.js'
import { SkipPasswordCheck } from '@/modules/auth/SkipPasswordCheck.decorator.js'

// 登录、续期和退出都会改写 Cookie。按浏览器访问的地址校验来源，代理需要保留原始 Host。
function checkOrigin(request: Request) {
  const origin = request.get('origin')
  const protocol = process.env.NODE_ENV === 'production' ? 'https' : request.protocol
  if (origin !== undefined && origin !== `${protocol}://${request.get('host')}`) {
    throw new ForbiddenException('请求来源不受信任')
  }
}

// 写入和清除必须使用相同的名称、域和路径，否则浏览器会保留原 Cookie。
const refreshCookieName = 'refresh_token'

function refreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/v1/auth',
  }
}

function clearRefreshCookie(response: Response) {
  response.cookie(refreshCookieName, '', { ...refreshCookieOptions(), maxAge: 0 })
}

// 只在事务提交后设置 Cookie。页面脚本读不到刷新凭证，查询报销单时也不会携带它。
function setRefreshCookie(response: Response, token: string, expires: Date) {
  response.cookie(refreshCookieName, token, { ...refreshCookieOptions(), expires })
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

    const { accessToken, refreshToken, refreshTokenExpiresAt, hasChangedInitialPassword } =
      await this.authService.login(dto.uid, dto.password)
    setRefreshCookie(response, refreshToken, refreshTokenExpiresAt)
    // passthrough 让 Nest 继续处理返回值。响应拦截器只把访问凭证放进 data。
    return { accessToken, hasChangedInitialPassword }
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RefreshDocs()
  async refreshToken(
    @Cookies(refreshCookieName) oldRefreshToken: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!oldRefreshToken) throw new UnauthorizedException('请重新登录')
    checkOrigin(request)

    const { accessToken, refreshToken, refreshTokenExpiresAt, hasChangedInitialPassword } =
      await this.authService.refreshToken(oldRefreshToken)
    setRefreshCookie(response, refreshToken, refreshTokenExpiresAt)
    return { accessToken, hasChangedInitialPassword }
  }

  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.OK)
  @LogoutDocs()
  async logout(
    @Cookies(refreshCookieName) refreshToken: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    checkOrigin(request)
    if (refreshToken) await this.authService.logout(refreshToken)

    // 事务失败时保留 Cookie，浏览器下次还能用它重试退出。
    clearRefreshCookie(response)
    return null
  }

  @Post('changePassword')
  @HttpCode(HttpStatus.OK)
  @SkipPasswordCheck()
  @ChangePasswordDocs()
  async changePassword(
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
    @Body({ schema: changePasswordSchema }) dto: ChangePasswordDto,
  ) {
    checkOrigin(request)

    const { sessionId, employeeId } = request

    if (!sessionId || !employeeId) {
      throw new UnauthorizedException('请求来源不受信任')
    }

    const { accessToken, refreshToken, refreshTokenExpiresAt, hasChangedInitialPassword } =
      await this.authService.changePassword(sessionId, employeeId, dto.oldPassword, dto.newPassword)
    setRefreshCookie(response, refreshToken, refreshTokenExpiresAt)
    return { accessToken, hasChangedInitialPassword }
  }
}
