import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtModule } from '@nestjs/jwt'
import type { validateEnvironment } from '@/config/environment.js'
import { AuthController } from '@/modules/auth/auth.controller.js'
import { AuthService } from '@/modules/auth/auth.service.js'
import { AuthGuard } from '@/modules/auth/auth.guard.js'
import { APP_GUARD } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: (configService: ConfigService<ReturnType<typeof validateEnvironment>>) => {
        const { secret, expiresIn } = configService.getOrThrow('jwtConfig', { infer: true })
        return { secret, signOptions: { expiresIn } }
      },
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([RefreshTokenEntity, AuthSessionEntity]),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
  ],
})
export class AuthModule {}
