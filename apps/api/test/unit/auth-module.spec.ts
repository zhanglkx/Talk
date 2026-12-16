import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { ConfigModule } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { Test, type TestingModule } from '@nestjs/testing'
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { readJwtConfig } from '@/config/environment.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { AuthModule } from '@/modules/auth/auth.module.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'

describe('登录模块注册', () => {
  let moduleRef: TestingModule
  // 使用非默认时长，避免模块写死 900 秒时测试仍通过。
  const jwtConfig = readJwtConfig({
    JWT_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    JWT_EXPIRES_IN: '137',
  })

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          skipProcessEnv: true,
          load: [() => ({ jwtConfig })],
        }),
        // 只收集模块注册的实体和仓库，不建立数据库连接。
        TypeOrmModule.forRoot({
          type: 'postgres',
          database: 'expense_test',
          autoLoadEntities: true,
          manualInitialization: true,
        }),
        AuthModule,
      ],
    }).compile()
  })

  afterAll(async () => {
    await moduleRef?.close()
  })

  it('会话和刷新凭证都进入数据源配置，并提供对应的仓库', () => {
    const db = moduleRef.get(DataSource)
    for (const entity of [AuthSessionEntity, RefreshTokenEntity]) {
      expect(db.options.entities).toContain(entity)
      expect(moduleRef.get(getRepositoryToken(entity))).toBe(db.getRepository(entity))
    }
  })

  it('使用配置中的密钥签名，并按配置的秒数设置过期时间', async () => {
    const sub = randomUUIDv7()
    const token = await moduleRef.get(JwtService).signAsync({ sub })
    // 独立验签，防止签发和验签同时用了错误的密钥。
    const verifier = new JwtService({ secret: jwtConfig.secret })
    const claims = await verifier.verifyAsync<{ sub: string; iat: number; exp: number }>(token)
    expect(claims.sub).toBe(sub)
    expect(claims.exp - claims.iat).toBe(jwtConfig.expiresIn)
  })
})
