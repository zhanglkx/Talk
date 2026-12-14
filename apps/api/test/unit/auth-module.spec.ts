import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { ConfigModule } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { readJwtConfig } from '@/config/environment.js'
import { AuthModule } from '@/modules/auth/auth.module.js'
import { AuthService } from '@/modules/auth/auth.service.js'

describe('登录模块的 JWT 配置', () => {
  it('使用配置中的密钥签名，并按配置的秒数设置过期时间', async () => {
    // 使用非默认时长，避免模块写死 900 秒时测试仍通过。
    const jwtConfig = readJwtConfig({
      JWT_SECRET: randomBytes(32).toString('hex'),
      JWT_EXPIRES_IN: '137',
    })
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          skipProcessEnv: true,
          load: [() => ({ jwtConfig })],
        }),
        AuthModule,
      ],
    })
      // 只验证模块注册，跳过登录服务对数据库的依赖。
      .overrideProvider(AuthService)
      .useValue({})
      .compile()

    try {
      const sub = randomUUIDv7()
      const token = await moduleRef.get(JwtService).signAsync({ sub })
      // 独立验签，防止签发和验签同时用了错误的密钥。
      const verifier = new JwtService({ secret: jwtConfig.secret })
      const claims = await verifier.verifyAsync<{ sub: string; iat: number; exp: number }>(token)
      expect(claims.sub).toBe(sub)
      expect(claims.exp - claims.iat).toBe(jwtConfig.expiresIn)
    } finally {
      await moduleRef.close()
    }
  })
})
