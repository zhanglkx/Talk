import { createHash, randomBytes, randomUUIDv7 } from 'node:crypto'
import { HttpException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { DataSource } from 'typeorm'
import { hashPassword } from '@/common/security/password-hash.js'
import { readJwtConfig } from '@/config/environment.js'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { CreateAuthSessionsAndRefreshTokens1797391945077 } from '@/database/migrations/1797391945077-CreateAuthSessionsAndRefreshTokens.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { AuthService } from '@/modules/auth/auth.service.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

describe('登录服务的员工查询和密码验证（PostgreSQL）', () => {
  // 服务会自己开启事务，连接池里的每个连接都要指向同一个隔离空间。
  const schema = `w03_auth_${randomUUIDv7().replaceAll('-', '')}`
  const db = new DataSource({
    type: 'postgres',
    ...readTestDatabaseConnection(process.env),
    entities: [DepartmentEntity, EmployeeEntity, AuthSessionEntity, RefreshTokenEntity],
    synchronize: false,
    schema,
    extra: { options: `-c search_path=${schema}` },
  })
  const { secret, expiresIn } = readJwtConfig(process.env)
  const jwt = new JwtService({ secret, signOptions: { expiresIn } })
  const service = new AuthService(db, jwt)
  const activeId = randomUUIDv7()
  const activeUid = randomUUIDv7()
  const disabledUid = randomUUIDv7()
  const password = ` ${randomBytes(24).toString('base64url')} `
  let created = false

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    await db.initialize()
    const runner = db.createQueryRunner()
    try {
      await runner.createSchema(schema)
      created = true
      expect(await runner.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
      await new CreateDepartmentsAndEmployees1797058223246().up(runner)
      await new CreateAuthSessionsAndRefreshTokens1797391945077().up(runner)
      const departmentId = randomUUIDv7()
      await runner.manager.insert(DepartmentEntity, { id: departmentId, name: '测试部门' })
      for (const uid of [activeUid, disabledUid]) {
        await runner.manager.insert(EmployeeEntity, {
          id: uid === activeUid ? activeId : randomUUIDv7(),
          uid,
          departmentId,
          userName: '测试员工',
          enabled: uid === activeUid,
          passwordHash: await hashPassword(password),
        })
      }
    } finally {
      await runner.release()
    }
  })

  afterAll(async () => {
    try {
      if (created) await db.query(`DROP SCHEMA "${schema}" CASCADE`)
    } finally {
      if (db.isInitialized) await db.destroy()
    }
  })

  it('原密码保留首尾空格，登录后能按刷新凭证哈希查回本次会话和员工', async () => {
    const before = Date.now()
    const { accessToken, refreshToken, refreshTokenExpiresAt } = await service.login(
      activeUid,
      password,
    )
    const after = Date.now()
    const verifier = new JwtService({ secret })
    const claims = await verifier.verifyAsync<{
      sub: string
      iat: number
      exp: number
      type: string
      sessionId: string
    }>(accessToken)
    expect(claims.sub).toBe(activeId)
    expect(claims.type).toBe('access')
    expect(claims.exp - claims.iat).toBe(expiresIn)
    expect(accessToken === refreshToken).toBe(false)
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex')
    const row = await db.manager.findOneOrFail(RefreshTokenEntity, {
      where: { tokenHash },
      relations: { session: true },
    })
    expect(row.sessionId).toBe(claims.sessionId)
    expect(row.session.employeeId).toBe(activeId)
    expect(row.session.revokedAt).toBeNull()
    expect(row.usedAt).toBeNull()
    expect(row.expiresAt).toEqual(refreshTokenExpiresAt)
    // JWT 的时间精度是秒，允许向下取整带来的不足一秒偏差。
    for (const [expiry, days] of [
      [row.expiresAt, 7],
      [row.session.expiresAt, 30],
    ] as const) {
      const issuedAt = expiry.getTime() - days * 86_400_000
      expect(issuedAt).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000)
      expect(issuedAt).toBeLessThanOrEqual(after)
    }
  })

  it('签发失败时原样抛出错误，不留下会话和刷新凭证', async () => {
    const count = () =>
      Promise.all([db.manager.count(AuthSessionEntity), db.manager.count(RefreshTokenEntity)])
    const before = await count()
    const failure = new Error('模拟签发失败')
    const sign = vi.spyOn(jwt, 'signAsync').mockRejectedValueOnce(failure)
    try {
      await expect(service.login(activeUid, password)).rejects.toBe(failure)
      expect(await count()).toEqual(before)
    } finally {
      sign.mockRestore()
    }
  })

  async function expectUnauthorized(uid: string, input: string) {
    try {
      await service.login(uid, input)
    } catch (error) {
      if (!(error instanceof HttpException)) throw new Error('登录失败时应抛出 HTTP 异常')
      // HTTP 状态由异常决定，不能只检查响应体里的业务 code。
      expect({ status: error.getStatus(), message: error.message }).toEqual({
        status: 401,
        message: '账号或密码错误',
      })
      return
    }
    throw new Error('这次登录应被拒绝，却通过了验证')
  }

  it('密码去掉首尾空格后不匹配，返回统一的 401', async () => {
    await expectUnauthorized(activeUid, password.trim())
  })

  it('停用员工即使密码正确也返回统一的 401', async () => {
    await expectUnauthorized(disabledUid, password)
  })

  it('账号不存在时返回与密码错误相同的 401', async () => {
    await expectUnauthorized(randomUUIDv7(), password)
  })
})
