import { Injectable, UnauthorizedException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { type DataSource } from 'typeorm'
import { verifyPassword } from '@/common/security/password-hash.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { JwtService } from '@nestjs/jwt'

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

      const jwt = this.jwtService.signAsync({ sub: user.id })

      return jwt
    })

    return res
  }
}
