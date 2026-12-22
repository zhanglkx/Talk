import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { Test, type TestingModule } from '@nestjs/testing'
import { DataSource, type QueryRunner } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { CreateAuthSessionsAndRefreshTokens1797391945077 } from '@/database/migrations/1797391945077-CreateAuthSessionsAndRefreshTokens.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { insertLegacyDepartment } from './support/legacy-department.js'

describe('登录会话和刷新凭证（PostgreSQL）', () => {
  let app: TestingModule
  let db: DataSource
  let runner: QueryRunner
  const employeeId = randomUUIDv7()
  const sessionId = randomUUIDv7()
  const tokenId = randomUUIDv7()
  const tokenHash = randomBytes(32).toString('hex')
  const sessionExpiry = new Date('2030-01-31T00:00:00Z')
  const tokenExpiry = new Date('2030-01-08T00:00:00Z')

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    readTestDatabaseConnection(process.env)
    // 从应用入口取数据源，避免测试自己注册实体掩盖模块漏配。
    const { AppModule } = await import('@/app.module.js')
    app = await Test.createTestingModule({ imports: [AppModule] }).compile()
    db = app.get(DataSource)
  })

  beforeEach(async () => {
    runner = db.createQueryRunner()
    await runner.startTransaction()
  })

  afterEach(async () => {
    try {
      if (runner.isTransactionActive) await runner.rollbackTransaction()
    } finally {
      await runner.release()
    }
  })

  afterAll(async () => {
    await app?.close()
  })

  async function createDepartment() {
    const departmentId = randomUUIDv7()
    await runner.manager.insert(DepartmentEntity, {
      id: departmentId,
      name: `测试部-${departmentId}`,
    })
    return departmentId
  }

  async function createEmployee() {
    await runner.manager.insert(EmployeeEntity, {
      id: employeeId,
      departmentId: await createDepartment(),
      uid: randomUUIDv7(),
      userName: '测试员工',
      passwordHash: 'test-hash',
    })
  }

  it('在独立空间升级、回滚和再次升级，原有员工始终保留', async () => {
    // 搜索路径只包含本次事务新建的 schema，回滚迁移不会碰到 public 下的表。
    const schema = `w04_${randomUUIDv7().replaceAll('-', '')}`
    await runner.query(`CREATE SCHEMA "${schema}"`)
    await runner.query(`SET LOCAL search_path TO "${schema}"`)
    expect(await runner.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
    await new CreateDepartmentsAndEmployees1797058223246().up(runner)
    const departmentId = randomUUIDv7()
    await insertLegacyDepartment(runner.manager, departmentId)
    // 回放会话迁移时员工表仍是 W03 版本，不能用包含后续新增列的实体写入。
    await runner.query(
      `INSERT INTO employees (id, uid, password_hash, user_name, department_id)
       VALUES ($1, $2, 'test-hash', '测试员工', $3)`,
      [employeeId, randomUUIDv7(), departmentId],
    )
    const migration = new CreateAuthSessionsAndRefreshTokens1797391945077()
    for (const step of ['up', 'down', 'up'] as const) {
      await migration[step](runner)
      const tables = await runner.query(`
        SELECT to_regclass('auth_sessions') IS NOT NULL AS sessions,
               to_regclass('refresh_tokens') IS NOT NULL AS tokens
      `)
      expect(tables).toEqual([{ sessions: step === 'up', tokens: step === 'up' }])
      expect(await runner.manager.existsBy(EmployeeEntity, { id: employeeId })).toBe(true)
    }
  })

  describe('已迁移的表', () => {
    beforeEach(async () => {
      await createEmployee()
      await runner.manager.insert(AuthSessionEntity, {
        id: sessionId,
        employeeId,
        expiresAt: sessionExpiry,
      })
      await runner.manager.insert(RefreshTokenEntity, {
        id: tokenId,
        sessionId,
        tokenHash,
        expiresAt: tokenExpiry,
      })
    })

    it('凭证能查到会话和员工，使用与撤销时间独立于各自的到期时间', async () => {
      const read = () =>
        runner.manager.findOneOrFail(RefreshTokenEntity, {
          where: { id: tokenId },
          relations: { session: { employee: true } },
        })
      const original = await read()
      expect(original).toMatchObject({
        sessionId,
        createdAt: expect.any(Date),
        usedAt: null,
        expiresAt: tokenExpiry,
        session: {
          id: sessionId,
          employeeId,
          employee: { id: employeeId },
          createdAt: expect.any(Date),
          revokedAt: null,
          expiresAt: sessionExpiry,
        },
      })
      const usedAt = new Date('2030-01-02T00:00:00Z')
      const revokedAt = new Date('2030-01-03T00:00:00Z')
      await runner.manager.update(RefreshTokenEntity, tokenId, { usedAt })
      await runner.manager.update(AuthSessionEntity, sessionId, { revokedAt })
      expect(await read()).toMatchObject({
        usedAt,
        expiresAt: tokenExpiry,
        session: { revokedAt, expiresAt: sessionExpiry },
      })
    })

    it('同一员工可多次登录，同一会话可保留多份凭证，但跨会话也不能重复哈希', async () => {
      const otherId = randomUUIDv7()
      await runner.manager.insert(AuthSessionEntity, {
        id: otherId,
        employeeId,
        expiresAt: sessionExpiry,
      })
      const token = {
        id: randomUUIDv7(),
        sessionId,
        tokenHash: randomBytes(32).toString('hex'),
        expiresAt: tokenExpiry,
      }
      await runner.manager.insert(RefreshTokenEntity, token)
      await expect(
        runner.manager.insert(RefreshTokenEntity, {
          ...token,
          id: randomUUIDv7(),
          sessionId: otherId,
          tokenHash,
        }),
      ).rejects.toMatchObject({
        driverError: { code: '23505', constraint: 'uq_refresh_tokens_token_hash' },
      })
    })

    it('拒绝超过 64 个字符的哈希', async () => {
      await expect(
        runner.manager.update(RefreshTokenEntity, tokenId, { tokenHash: 'a'.repeat(65) }),
      ).rejects.toMatchObject({ driverError: { code: '22001' } })
    })

    it.each([
      ['auth_sessions', 'id', sessionId],
      ['auth_sessions', 'employee_id', sessionId],
      ['auth_sessions', 'created_at', sessionId],
      ['auth_sessions', 'expires_at', sessionId],
      ['refresh_tokens', 'id', tokenId],
      ['refresh_tokens', 'session_id', tokenId],
      ['refresh_tokens', 'token_hash', tokenId],
      ['refresh_tokens', 'created_at', tokenId],
      ['refresh_tokens', 'expires_at', tokenId],
    ])('%s.%s 不能写入空值', async (table, column, id) => {
      await expect(
        runner.query(`UPDATE "${table}" SET "${column}" = NULL WHERE id = $1`, [id]),
      ).rejects.toMatchObject({ driverError: { code: '23502', table, column } })
    })

    it('拒绝重复的会话主键', async () => {
      await expect(
        runner.manager.insert(AuthSessionEntity, {
          id: sessionId,
          employeeId,
          expiresAt: sessionExpiry,
        }),
      ).rejects.toMatchObject({ driverError: { code: '23505', constraint: 'pk_auth_sessions' } })
    })

    it('拒绝重复的凭证主键', async () => {
      await expect(
        runner.manager.insert(RefreshTokenEntity, {
          id: tokenId,
          sessionId,
          tokenHash: randomBytes(32).toString('hex'),
          expiresAt: tokenExpiry,
        }),
      ).rejects.toMatchObject({ driverError: { code: '23505', constraint: 'pk_refresh_tokens' } })
    })

    it('拒绝关联不存在的员工', async () => {
      await expect(
        runner.manager.update(AuthSessionEntity, sessionId, { employeeId: randomUUIDv7() }),
      ).rejects.toMatchObject({
        driverError: { code: '23503', constraint: 'fk_auth_sessions_employee' },
      })
    })

    it('拒绝关联不存在的会话', async () => {
      await expect(
        runner.manager.update(RefreshTokenEntity, tokenId, { sessionId: randomUUIDv7() }),
      ).rejects.toMatchObject({
        driverError: { code: '23503', constraint: 'fk_refresh_tokens_session' },
      })
    })

    it('有会话的员工不能直接删除', async () => {
      await expect(runner.manager.delete(EmployeeEntity, employeeId)).rejects.toMatchObject({
        driverError: { code: '23503', constraint: 'fk_auth_sessions_employee' },
      })
    })

    it('有刷新凭证的会话不能直接删除', async () => {
      await expect(runner.manager.delete(AuthSessionEntity, sessionId)).rejects.toMatchObject({
        driverError: { code: '23503', constraint: 'fk_refresh_tokens_session' },
      })
    })

    it('员工和会话的主键更新时，关联的外键同步更新', async () => {
      const newEmployeeId = randomUUIDv7()
      const newSessionId = randomUUIDv7()
      await runner.manager.update(EmployeeEntity, employeeId, { id: newEmployeeId })
      await runner.manager.update(AuthSessionEntity, sessionId, { id: newSessionId })
      const token = await runner.manager.findOneOrFail(RefreshTokenEntity, {
        where: { id: tokenId },
        relations: { session: true },
      })
      expect(token).toMatchObject({
        sessionId: newSessionId,
        session: { employeeId: newEmployeeId },
      })
    })
  })
})
