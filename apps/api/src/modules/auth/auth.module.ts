import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtModule } from '@nestjs/jwt'
import type { validateEnvironment } from '@/config/environment.js'
import { AuthController } from '@/modules/auth/auth.controller.js'
import { AuthService } from '@/modules/auth/auth.service.js'

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: (configService: ConfigService<ReturnType<typeof validateEnvironment>>) => {
        const { secret, expiresIn } = configService.getOrThrow('jwtConfig', { infer: true })
        return { secret, signOptions: { expiresIn } }
      },
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService],
})
export class AuthModule {}
