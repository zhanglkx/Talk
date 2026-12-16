import { Injectable, UnauthorizedException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource } from 'typeorm'
import { verifyPassword } from '@/common/security/password-hash.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { JwtService } from '@nestjs/jwt'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { randomUUIDv7, createHash } from 'node:crypto'

@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly datasource: DataSource,
    private readonly jwtService: JwtService,
  ) {}

  async login(uid: string, password: string) {
    const res = this.datasource.transaction(async (manager) => {
      const user = await manager.getRepository(EmployeeEntity).findOne({
        where: { uid },
        select: {
          passwordHash: true,
          enabled: true,
          id: true,
        },
      })

      if (!user || !user.enabled) {
        throw new UnauthorizedException('账号或密码错误')
      }

      // 验证密码逻辑
      const isMatch = await verifyPassword(user.passwordHash, password)
      if (!isMatch) {
        throw new UnauthorizedException('账号或密码错误')
      }

      const id = randomUUIDv7()
      const expiresAt = new Date(new Date().getTime() + 90 * 24 * 60 * 60 * 60)

      const authSession = await manager.getRepository(AuthSessionEntity).insert({
        id: id,
        employeeId: user.id,
        expiresAt: expiresAt,
      })

      const accessToken = await this.jwtService.signAsync({ sub: user.id, type: access })
      const refreshToken = await this.jwtService.signAsync({ sub: user.id, type: access })

      const refreshTokenHash = createHash('sha256').update(refreshToken).digest('hex')

      manager.getRepository(RefreshTokenEntity).insert({
        id: randomUUIDv7(),
        sessionId: id,
        tokenHash: refreshTokenHash,
      })

      return {
        accessToken: accessToken,
        refreshToken: refreshToken,
        refreshTokenExpiresAt: expiresAt,
      }
    })

    return res
  }
}
