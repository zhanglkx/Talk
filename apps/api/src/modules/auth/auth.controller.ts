import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common'
import { AuthService } from '@/modules/auth/auth.service.js'
import { loginSchema, type LoginDto } from '@/modules/auth/dto/login.dto.js'
import { Public } from '@/modules/auth/public.decorator.js'

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  login(@Body({ schema: loginSchema }) dto: LoginDto) {
    return this.authService.login(dto.uid, dto.password)
  }
}
