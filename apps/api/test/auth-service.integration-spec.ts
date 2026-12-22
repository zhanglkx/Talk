import { createHash, randomBytes, randomUUIDv7 } from 'node:crypto'
import { HttpException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { DataSource } from 'typeorm'
import { getSqlState } from '@/common/database/sql-state.js'
import * as passwords from '@/common/security/password-hash.js'
import { readJwtConfig } from '@/config/environment.js'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { CreateAuthSessionsAndRefreshTokens1797391945077 } from '@/database/migrations/1797391945077-CreateAuthSessionsAndRefreshTokens.js'
import { AddEmployeeInitialPasswordStatus1797498204967 } from '@/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { AuthService } from '@/modules/auth/auth.service.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { insertLegacyDepartment } from './support/legacy-department.js'

describe('认证服务（PostgreSQL）', () => {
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
  const jwtConfig = readJwtConfig(process.env)
  const { secret, refreshSecret, expiresIn } = jwtConfig
  const jwt = new JwtService({ secret, signOptions: { expiresIn } })
  const service = new AuthService(db, jwt, new ConfigService({ jwtConfig }))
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
      await new AddEmployeeInitialPasswordStatus1797498204967().up(runner)
      const departmentId = randomUUIDv7()
      await insertLegacyDepartment(runner.manager, departmentId)
      for (const uid of [activeUid, disabledUid]) {
        await runner.manager.insert(EmployeeEntity, {
          id: uid === activeUid ? activeId : randomUUIDv7(),
          uid,
          departmentId,
          userName: '测试员工',
          enabled: uid === activeUid,
          passwordHash: await passwords.hashPassword(password),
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
    type Claims = {
      sub: string
      iat: number
      exp: number
      type: string
      sessionId: string
      jti: string
    }
    const claims = await verifier.verifyAsync<Claims>(accessToken, { algorithms: ['HS256'] })
    const refresh = await verifier.verifyAsync<Claims>(refreshToken, {
      secret: refreshSecret,
      algorithms: ['HS256'],
    })
    await expect(verifier.verifyAsync(refreshToken)).rejects.toThrow('invalid signature')
    await expect(verifier.verifyAsync(accessToken, { secret: refreshSecret })).rejects.toThrow(
      'invalid signature',
    )
    expect(claims.sub).toBe(activeId)
    expect(claims.type).toBe('access')
    expect(claims.exp - claims.iat).toBe(expiresIn)
    expect(refresh.sub).toBe(activeId)
    expect(refresh.sessionId).toBe(claims.sessionId)
    expect(refresh.type).toBe('refresh')
    expect(refresh.jti).not.toBe(claims.jti)
    expect(refresh.exp - refresh.iat).toBe(7 * 86_400)
    expect(refreshTokenExpiresAt.getTime()).toBe(refresh.exp * 1000)
    expect(accessToken === refreshToken).toBe(false)
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex')
    const row = await db.manager.findOneOrFail(RefreshTokenEntity, {
      where: { tokenHash },
      relations: { session: true },
    })
    expect(row.sessionId).toBe(claims.sessionId)
    expect(row.id).toBe(refresh.jti)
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

  it('登录和续期读取员工当前的首次改密状态', async () => {
    const login = await service.login(activeUid, password)
    expect(login.hasChangedInitialPassword).toBe(false)
    const firstRefresh = await service.refreshToken(login.refreshToken)
    expect(firstRefresh.hasChangedInitialPassword).toBe(false)

    // 只切换隔离库中的标记，保留有效会话，验证续期不会沿用登录时的旧值。
    await db.manager.update(EmployeeEntity, activeId, { hasChangedInitialPassword: true })
    try {
      const renewed = await service.refreshToken(firstRefresh.refreshToken)
      expect(renewed.hasChangedInitialPassword).toBe(true)
      const nextLogin = await service.login(activeUid, password)
      expect(nextLogin.hasChangedInitialPassword).toBe(true)
    } finally {
      await db.manager.update(EmployeeEntity, activeId, { hasChangedInitialPassword: false })
    }
  })

  it('密码校验通过、创建会话前，另一连接可以共享读取员工，但不能抢先改密', async () => {
    let checked = false
    const probe = {
      listenTo: () => AuthSessionEntity,
      async beforeInsert() {
        // 登录事务占用一个连接。另一个连接立即试锁，避免用延时猜测并发顺序。
        const sql = 'SELECT 1 FROM employees WHERE id = $1'
        await db.query(`${sql} FOR SHARE NOWAIT`, [activeId])
        await expect(db.query(`${sql} FOR UPDATE NOWAIT`, [activeId])).rejects.toMatchObject({
          driverError: { code: '55P03' }, // PostgreSQL 无法立即取得行锁。
        })
        checked = true
      },
    }
    db.subscribers.push(probe)
    try {
      await service.login(activeUid, password)
      expect(checked).toBe(true)
    } finally {
      db.subscribers.splice(db.subscribers.indexOf(probe), 1)
    }
  })

  function countRecords() {
    return Promise.all([db.manager.count(AuthSessionEntity), db.manager.count(RefreshTokenEntity)])
  }

  async function loginForRefresh(uid: string = activeUid) {
    const { refreshToken } = await service.login(uid, password)
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex')
    const { sessionId } = await db.manager.findOneByOrFail(RefreshTokenEntity, { tokenHash })
    return { refreshToken, tokenHash, sessionId }
  }

  // 只保留状态码，避免并发断言失败时打印成功返回的两份凭证。
  async function refreshStatus(token: string) {
    try {
      await service.refreshToken(token)
      return 200
    } catch (error) {
      if (error instanceof HttpException) return error.getStatus()
      throw error
    }
  }

  describe('刷新凭证轮换与退出', () => {
    it('重复退出只撤销本次登录，保留凭证记录和同一员工的其他会话', async () => {
      const computer = await loginForRefresh()
      const phone = await loginForRefresh()
      const sessions = db.getRepository(AuthSessionEntity)
      const before = await countRecords()
      await service.logout(computer.refreshToken)
      const revoked = await sessions.findOneByOrFail({ id: computer.sessionId })
      expect(revoked.revokedAt).toBeInstanceOf(Date)
      await service.logout(computer.refreshToken)
      expect(await sessions.findOneByOrFail({ id: computer.sessionId })).toEqual(revoked)
      expect(await countRecords()).toEqual(before)
      expect(await refreshStatus(computer.refreshToken)).toBe(401)
      expect(await refreshStatus(phone.refreshToken)).toBe(200)
    })

    it('无法匹配的 Cookie 和已到期的会话都允许退出，不影响有效会话', async () => {
      const active = await loginForRefresh()
      const expired = await loginForRefresh()
      await db.manager.update(AuthSessionEntity, expired.sessionId, { expiresAt: new Date(0) })
      await service.logout(randomUUIDv7())
      await service.logout(expired.refreshToken)
      const row = await db.manager.findOneByOrFail(AuthSessionEntity, { id: expired.sessionId })
      expect(row.revokedAt).toBeNull()
      expect(await refreshStatus(active.refreshToken)).toBe(200)
    })

    it('先刷新后退出，即使旧凭证已用且过期，也能撤销新凭证所在的会话', async () => {
      const { refreshToken, tokenHash, sessionId } = await loginForRefresh()
      const next = await service.refreshToken(refreshToken)
      const old = await db.manager.findOneByOrFail(RefreshTokenEntity, { tokenHash })
      // 模拟轮换后旧 JWT 已到期，新凭证仍然有效。
      const expired = await jwt.signAsync(
        { sub: activeId, sessionId, jti: old.id, type: 'refresh' },
        { secret: refreshSecret, expiresIn: -60 },
      )
      await db.manager.update(RefreshTokenEntity, old.id, {
        tokenHash: createHash('sha256').update(expired).digest('hex'),
        expiresAt: new Date(Date.now() - 60_000),
      })
      await service.logout(expired)
      expect(await refreshStatus(next.refreshToken)).toBe(401)
    })

    it('刷新和退出同时发生，无论谁先拿到锁，退出后都不能继续续期', async () => {
      const { refreshToken, sessionId } = await loginForRefresh()
      const [refresh, logout] = await Promise.allSettled([
        service.refreshToken(refreshToken),
        service.logout(refreshToken),
      ])
      expect(logout.status).toBe('fulfilled')
      const row = await db.manager.findOneByOrFail(AuthSessionEntity, { id: sessionId })
      expect(row.revokedAt).toBeInstanceOf(Date)
      if (refresh.status === 'fulfilled') {
        expect(await refreshStatus(refresh.value.refreshToken)).toBe(401)
      } else {
        expect(refresh.reason).toMatchObject({ status: 401 })
      }
      expect(await refreshStatus(refreshToken)).toBe(401)
    })

    it('撤销写入失败时保留原会话，仍能用原凭证重试退出', async () => {
      const { refreshToken, sessionId } = await loginForRefresh()
      await db.query(
        'ALTER TABLE auth_sessions ADD CONSTRAINT test_logout CHECK (revoked_at IS NULL) NOT VALID',
      )
      try {
        await expect(service.logout(refreshToken)).rejects.toMatchObject({
          driverError: { code: '23514', constraint: 'test_logout' },
        })
      } finally {
        await db.query('ALTER TABLE auth_sessions DROP CONSTRAINT test_logout')
      }
      const row = await db.manager.findOneByOrFail(AuthSessionEntity, { id: sessionId })
      expect(row.revokedAt).toBeNull()
      await service.logout(refreshToken)
      expect(await refreshStatus(refreshToken)).toBe(401)
    })

    it('沿用原会话，保存新凭证，旧凭证用过后失效', async () => {
      const { refreshToken, tokenHash, sessionId } = await loginForRefresh()
      const next = await service.refreshToken(refreshToken)
      const old = await db.manager.findOneByOrFail(RefreshTokenEntity, { tokenHash })
      expect(old.usedAt).toBeInstanceOf(Date)
      const newHash = createHash('sha256').update(next.refreshToken).digest('hex')
      const row = await db.manager.findOneByOrFail(RefreshTokenEntity, { tokenHash: newHash })
      expect(row.sessionId).toBe(sessionId)
      expect(row.usedAt).toBeNull()
      expect(row.expiresAt).toEqual(next.refreshTokenExpiresAt)
      const access = await jwt.verifyAsync(next.accessToken)
      const refresh = await jwt.verifyAsync(next.refreshToken, { secret: refreshSecret })
      expect(access.type).toBe('access')
      expect(refresh.type).toBe('refresh')
      expect(access.exp - access.iat).toBe(expiresIn)
      expect(refresh.exp - refresh.iat).toBe(7 * 86_400)
      expect(refresh.jti).toBe(row.id)
      for (const claims of [access, refresh]) {
        expect(claims.sub).toBe(activeId)
        expect(claims.sessionId).toBe(sessionId)
      }
      expect(row.expiresAt.getTime()).toBe(refresh.exp * 1000)
      expect(await refreshStatus(refreshToken)).toBe(401)
      expect(await refreshStatus(next.refreshToken)).toBe(200)
    })

    it('会话只剩五分钟时，两份新凭证和 Cookie 都在会话截止时到期', async () => {
      const { refreshToken, sessionId } = await loginForRefresh()
      const deadline = Math.floor(Date.now() / 1000) + 300
      await db.manager.update(AuthSessionEntity, sessionId, {
        expiresAt: new Date(deadline * 1000),
      })
      const next = await service.refreshToken(refreshToken)
      const access = await jwt.verifyAsync(next.accessToken)
      const refresh = await jwt.verifyAsync(next.refreshToken, { secret: refreshSecret })
      expect({
        access: access.exp,
        refresh: refresh.exp,
        cookie: next.refreshTokenExpiresAt.getTime() / 1000,
      }).toEqual({ access: deadline, refresh: deadline, cookie: deadline })
    })

    it('两个请求同时使用同一份有效凭证，只有一个成功且只新增一条凭证', async () => {
      const { refreshToken, sessionId } = await loginForRefresh()
      const statuses = await Promise.all([refreshStatus(refreshToken), refreshStatus(refreshToken)])
      expect(statuses.sort((a, b) => a - b)).toEqual([200, 401])
      expect(await db.manager.countBy(RefreshTokenEntity, { sessionId })).toBe(2)
    })

    it('刷新凭证尚未过期，但会话已过期时返回 401', async () => {
      const { refreshToken, sessionId } = await loginForRefresh()
      await db.manager.update(AuthSessionEntity, sessionId, {
        expiresAt: new Date(Date.now() - 1000),
      })
      expect(await refreshStatus(refreshToken)).toBe(401)
    })

    it('会话已撤销时，即使刷新凭证仍在有效期内也返回 401', async () => {
      const { refreshToken, sessionId } = await loginForRefresh()
      await db.manager.update(AuthSessionEntity, sessionId, { revokedAt: new Date() })
      expect(await refreshStatus(refreshToken)).toBe(401)
    })

    it('登录后员工被停用，原会话不能再续期', async () => {
      const { refreshToken } = await loginForRefresh()
      await db.manager.update(EmployeeEntity, activeId, { enabled: false })
      try {
        expect(await refreshStatus(refreshToken)).toBe(401)
      } finally {
        await db.manager.update(EmployeeEntity, activeId, { enabled: true })
      }
    })

    it('会话仍有效，但刷新凭证已使用时返回 401', async () => {
      const { refreshToken, tokenHash } = await loginForRefresh()
      await db.manager.update(RefreshTokenEntity, { tokenHash }, { usedAt: new Date() })
      expect(await refreshStatus(refreshToken)).toBe(401)
    })

    it('JWT 仍有效，但数据库里的刷新凭证已过期时返回 401', async () => {
      const { refreshToken, tokenHash } = await loginForRefresh()
      await db.manager.update(RefreshTokenEntity, { tokenHash }, { expiresAt: new Date(0) })
      expect(await refreshStatus(refreshToken)).toBe(401)
    })

    it.each(['sub', 'sessionId', 'jti'] as const)('哈希匹配但 %s 不符时拒绝续期', async (field) => {
      const { refreshToken, tokenHash } = await loginForRefresh()
      const claims = await jwt.verifyAsync(refreshToken, { secret: refreshSecret })
      const token = await jwt.signAsync(
        {
          sub: claims.sub,
          sessionId: claims.sessionId,
          jti: claims.jti,
          type: 'refresh',
          [field]: randomUUIDv7(),
        },
        { secret: refreshSecret, algorithm: 'HS256' },
      )
      const hash = createHash('sha256').update(token).digest('hex')
      await db.manager.update(RefreshTokenEntity, { tokenHash }, { tokenHash: hash })
      expect(await refreshStatus(token)).toBe(401)
      const old = await db.manager.findOneByOrFail(RefreshTokenEntity, { tokenHash: hash })
      expect(old.usedAt).toBeNull()
    })

    it('新凭证写入失败时回滚旧凭证的使用标记，原凭证仍可重试', async () => {
      const { refreshToken, tokenHash, sessionId } = await loginForRefresh()
      // 仅在本套测试的临时表上允许标记已用，拒绝插入新的未使用凭证。
      await db.query(
        'ALTER TABLE refresh_tokens ADD CONSTRAINT test_rotation CHECK (used_at IS NOT NULL) NOT VALID',
      )
      try {
        await expect(refreshStatus(refreshToken)).rejects.toMatchObject({
          driverError: { code: '23514', constraint: 'test_rotation' },
        })
      } finally {
        await db.query('ALTER TABLE refresh_tokens DROP CONSTRAINT test_rotation')
      }
      const old = await db.manager.findOneByOrFail(RefreshTokenEntity, { tokenHash })
      expect(old.usedAt).toBeNull()
      expect(await db.manager.countBy(RefreshTokenEntity, { sessionId })).toBe(1)
      expect(await refreshStatus(refreshToken)).toBe(200)
    })

    it('会话和凭证编号均匹配，但完整凭证的哈希不匹配时返回 401', async () => {
      const { refreshToken, tokenHash } = await loginForRefresh()
      await db.manager.update(
        RefreshTokenEntity,
        { tokenHash },
        {
          tokenHash: randomBytes(32).toString('hex'),
        },
      )
      expect(await refreshStatus(refreshToken)).toBe(401)
    })

    it('签名正确但数据库没有对应记录时返回 401', async () => {
      const token = await jwt.signAsync(
        { sub: activeId, type: 'refresh', sessionId: randomUUIDv7(), jti: randomUUIDv7() },
        { secret: refreshSecret, algorithm: 'HS256' },
      )
      expect(await refreshStatus(token)).toBe(401)
    })
  })

  it('签发失败时原样抛出错误，不留下会话和刷新凭证', async () => {
    const before = await countRecords()
    const failure = new Error('模拟签发失败')
    const sign = vi.spyOn(jwt, 'signAsync').mockRejectedValueOnce(failure)
    try {
      await expect(service.login(activeUid, password)).rejects.toBe(failure)
      expect(await countRecords()).toEqual(before)
    } finally {
      sign.mockRestore()
    }
  })

  it('刷新凭证写入失败时，先写入的会话也会回滚', async () => {
    const before = await countRecords()
    // 只对本套测试的隔离表施加约束，让第二次写入在 PostgreSQL 中失败。
    await db.query(
      'ALTER TABLE refresh_tokens ADD CONSTRAINT test_refuse_token CHECK (false) NOT VALID',
    )
    try {
      await expect(service.login(activeUid, password)).rejects.toMatchObject({
        driverError: { code: '23514', constraint: 'test_refuse_token' },
      })
      expect(await countRecords()).toEqual(before)
    } finally {
      await db.query('ALTER TABLE refresh_tokens DROP CONSTRAINT test_refuse_token')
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

  describe('首次改密的加锁与校验', () => {
    const newPassword = randomBytes(12).toString('hex') + 'Aa1!'
    let employeeId: string
    let employeeUid: string
    let sessionId: string

    beforeEach(async () => {
      // 每次使用独立的员工和会话，改密成功也不会改变其他用例的初始状态。
      employeeId = randomUUIDv7()
      employeeUid = randomUUIDv7()
      sessionId = randomUUIDv7()
      const { departmentId, passwordHash } = await db.manager.findOneOrFail(EmployeeEntity, {
        where: { id: activeId },
        select: { departmentId: true, passwordHash: true },
      })
      await db.manager.insert(EmployeeEntity, {
        id: employeeId,
        uid: employeeUid,
        departmentId,
        userName: '改密测试员工',
        passwordHash,
      })
      await db.manager.insert(AuthSessionEntity, {
        id: sessionId,
        employeeId,
        expiresAt: new Date(Date.now() + 60_000),
      })
    })

    function readEmployee() {
      return db.manager.findOneOrFail(EmployeeEntity, {
        where: { id: employeeId },
        select: { passwordHash: true, hasChangedInitialPassword: true },
      })
    }

    // 只断言公开的状态和提示，避免失败时输出成功请求返回的凭证。
    async function change(input = password) {
      try {
        await service.changePassword(sessionId, employeeId, input, newPassword)
        return { status: 200 }
      } catch (error) {
        if (error instanceof HttpException) {
          const response = error.getResponse()
          const fieldErrors =
            typeof response === 'object' && 'fieldErrors' in response
              ? response.fieldErrors
              : undefined
          return { status: error.getStatus(), message: error.message, fieldErrors }
        }
        // 数据库异常可能包含写入参数，避免把密码哈希带进测试输出。
        const state = getSqlState(error)
        if (state) throw new Error(`改密发生数据库异常，状态码 ${state}`)
        throw error
      }
    }

    it('首次改密更新本人密码和状态，新会话从签发时起有效 30 天', async () => {
      const updated = await service.changePassword(sessionId, employeeId, password, newPassword)
      const employee = await readEmployee()
      expect(employee.hasChangedInitialPassword).toBe(true)
      expect(updated.hasChangedInitialPassword).toBe(true)
      const claims = await jwt.verifyAsync<{ sessionId: string; sub: string; iat: number }>(
        updated.accessToken,
      )
      expect(claims.sub).toBe(employeeId)
      expect(claims.sessionId).not.toBe(sessionId)
      const session = await db.manager.findOneByOrFail(AuthSessionEntity, { id: claims.sessionId })
      expect(session.employeeId).toBe(employeeId)
      expect(session.revokedAt).toBeNull()
      expect(session.expiresAt.getTime()).toBe((claims.iat + 30 * 86_400) * 1000)
      await expectUnauthorized(employeeUid, password)
      const login = await service.login(employeeUid, newPassword)
      expect(login.hasChangedInitialPassword).toBe(true)
    })

    it('原密码错误返回 400，保留密码、改密状态和会话', async () => {
      const before = await readEmployee()
      const counts = await countRecords()
      const hash = vi.spyOn(passwords, 'hashPassword')
      try {
        const result = await change(password.trim())
        expect(result).toEqual({
          status: 400,
          message: '原密码错误',
          fieldErrors: [{ path: ['oldPassword'], message: '原密码错误' }],
        })
        expect(hash.mock.calls.length).toBe(0)
      } finally {
        hash.mockRestore()
      }
      const after = await readEmployee()
      expect(after.passwordHash === before.passwordHash).toBe(true)
      expect(after.hasChangedInitialPassword).toBe(false)
      expect(
        (await db.manager.findOneByOrFail(AuthSessionEntity, { id: sessionId })).revokedAt,
      ).toBeNull()
      expect(await countRecords()).toEqual(counts)
    })

    it.each([
      { name: '原密码正确', correct: true },
      { name: '原密码错误', correct: false },
    ])('会话有效但已完成首次改密，$name 时也应在验证密码前返回 409', async ({ correct }) => {
      await db.manager.update(EmployeeEntity, employeeId, { hasChangedInitialPassword: true })
      const verify = vi.spyOn(passwords, 'verifyPassword')
      try {
        const result = await change(correct ? password : password.trim())
        expect(result).toEqual({ status: 409, message: '已经完成首次改密' })
        expect(verify.mock.calls.length).toBe(0)
      } finally {
        verify.mockRestore()
      }
    })

    it.each([
      { name: '员工不存在', missingEmployee: true },
      { name: '员工停用', employee: { enabled: false } },
      { name: '会话不存在', missingSession: true },
      { name: '他人的会话', session: { employeeId: activeId } },
      { name: '会话已过期', session: { expiresAt: new Date(0) } },
      { name: '会话已撤销', session: { revokedAt: new Date() } },
      {
        name: '改密后旧会话已撤销',
        employee: { hasChangedInitialPassword: true },
        session: { revokedAt: new Date() },
      },
    ])('$name 时应在处理密码之前返回 401', async (scenario) => {
      if (scenario.missingEmployee) employeeId = randomUUIDv7()
      if (scenario.missingSession) sessionId = randomUUIDv7()
      if (scenario.employee) await db.manager.update(EmployeeEntity, employeeId, scenario.employee)
      if (scenario.session) await db.manager.update(AuthSessionEntity, sessionId, scenario.session)
      // 只看 401 会掩盖错误分支，例如已过期会话走到密码比对才被拒绝。
      const verify = vi.spyOn(passwords, 'verifyPassword')
      const hash = vi.spyOn(passwords, 'hashPassword')
      try {
        expect(await change()).toMatchObject({ status: 401 })
        expect(verify.mock.calls.length + hash.mock.calls.length).toBe(0)
      } finally {
        verify.mockRestore()
        hash.mockRestore()
      }
    })

    it.each([
      { name: '会话仍有效，原密码错误返回 400', expiresWhileWaiting: false, status: 400 },
      { name: '会话恰好到期，优先返回 401', expiresWhileWaiting: true, status: 401 },
    ])('改密持有员工写锁并等待会话写锁，拿到锁时$name', async ({ expiresWhileWaiting, status }) => {
      const holder = db.createQueryRunner()
      try {
        await holder.startTransaction()
        // 共享锁允许其他连接共享读取，只有申请写锁的改密请求才需要等待。
        // PID（Process ID，进程编号）用于识别持锁的数据库连接。
        const [owner]: { pid: number; expiresAt: Date }[] = await holder.query(
          'SELECT pg_backend_pid() AS pid, expires_at AS "expiresAt" FROM auth_sessions WHERE id = $1 FOR SHARE',
          [sessionId],
        )
        const pending = change(password.trim())
        let result
        try {
          // 通过另一连接查看阻塞关系，避免沿用当前事务的统计快照。
          await vi.waitFor(
            async () => {
              const blocked = await db.query(
                `SELECT 1 FROM pg_stat_activity
                 WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))`,
                [owner.pid],
              )
              expect(blocked).toHaveLength(1)
            },
            { timeout: 2000 },
          )
          await expect(
            db.query('SELECT 1 FROM employees WHERE id = $1 FOR SHARE NOWAIT', [employeeId]),
          ).rejects.toMatchObject({ driverError: { code: '55P03' } })
          if (expiresWhileWaiting) {
            // 确认改密已被阻塞后再推进应用时间，数据库锁和等待仍使用真实连接。
            vi.useFakeTimers({ toFake: ['Date'], now: owner.expiresAt })
          }
        } finally {
          await holder.rollbackTransaction()
          result = await pending
        }
        expect(result.status).toBe(status)
      } finally {
        if (expiresWhileWaiting) vi.useRealTimers()
        if (holder.isTransactionActive) await holder.rollbackTransaction()
        await holder.release()
      }
    })

    it('两台设备同时改密仅一次成功，另一台的旧会话返回 401', async () => {
      const phone = await loginForRefresh(employeeUid)
      const otherPassword = randomBytes(12).toString('hex') + 'Bb2!'
      const attempts = await Promise.allSettled([
        service.changePassword(sessionId, employeeId, password, newPassword),
        service.changePassword(phone.sessionId, employeeId, password, otherPassword),
      ])
      const winner = attempts.find((attempt) => attempt.status === 'fulfilled')
      const loser = attempts.find((attempt) => attempt.status === 'rejected')
      if (!winner || !loser) throw new Error('两次并发改密应仅一次成功')
      expect(loser.reason).toMatchObject({ status: 401 })
      const expected = attempts[0] === winner ? newPassword : otherPassword
      expect(await passwords.verifyPassword((await readEmployee()).passwordHash, expected)).toBe(
        true,
      )
      expect(await refreshStatus(phone.refreshToken)).toBe(401)
      expect(await refreshStatus(winner.value.refreshToken)).toBe(200)
    })

    it.each(['旧密码登录', '当前会话续期', '其他设备续期'])(
      '与%s并发时，改密提交后只保留新会话',
      async (scenario) => {
        const phone = await loginForRefresh(employeeUid)
        const current = scenario === '当前会话续期' ? phone.sessionId : sessionId
        const [changeResult, concurrent] = await Promise.allSettled([
          service.changePassword(current, employeeId, password, newPassword),
          scenario === '旧密码登录'
            ? service.login(employeeUid, password)
            : service.refreshToken(phone.refreshToken),
        ])
        if (changeResult.status !== 'fulfilled') throw new Error('改密应成功')
        // 登录或续期若抢先成功，签发的凭证仍属于改密前的会话。
        if (concurrent.status === 'fulfilled') {
          expect(await refreshStatus(concurrent.value.refreshToken)).toBe(401)
        } else {
          expect(concurrent.reason).toMatchObject({ status: 401 })
        }
        const sessions = await db.manager.findBy(AuthSessionEntity, { employeeId })
        expect(sessions.filter((session) => !session.revokedAt)).toHaveLength(1)
        expect(await refreshStatus(changeResult.value.refreshToken)).toBe(200)
      },
    )

    it.each(['签发', '刷新凭证写入'])(
      '%s失败时，密码、改密状态和全部旧会话一起回滚',
      async (stage) => {
        const phone = await loginForRefresh(employeeUid)
        const previous = await readEmployee()
        const counts = await countRecords()
        if (stage === '签发') {
          const failure = new Error('模拟改密签发失败')
          const sign = vi.spyOn(jwt, 'signAsync').mockRejectedValueOnce(failure)
          try {
            await expect(change()).rejects.toBe(failure)
          } finally {
            sign.mockRestore()
          }
        } else {
          // 仅拒绝独立测试空间内的新凭证，保留改密前已有的数据。
          await db.query(
            'ALTER TABLE refresh_tokens ADD CONSTRAINT test_change_password CHECK (false) NOT VALID',
          )
          try {
            await expect(change()).rejects.toThrow('改密发生数据库异常，状态码 23514')
          } finally {
            await db.query('ALTER TABLE refresh_tokens DROP CONSTRAINT test_change_password')
          }
        }
        const employee = await readEmployee()
        expect(employee.passwordHash === previous.passwordHash).toBe(true)
        expect(employee.hasChangedInitialPassword).toBe(false)
        expect(await countRecords()).toEqual(counts)
        const sessions = await db.manager.findBy(AuthSessionEntity, { employeeId })
        expect(sessions).toHaveLength(2)
        expect(sessions.every((session) => session.revokedAt === null)).toBe(true)
        expect(await refreshStatus(phone.refreshToken)).toBe(200)
      },
    )
  })
})
