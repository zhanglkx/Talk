import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Logger, type INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { getDataSourceToken } from '@nestjs/typeorm'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { DataSource, In, IsNull } from 'typeorm'
import { hashPassword } from '@/common/security/password-hash.js'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { configureApp } from '@/configure-app.js'
import { CreateExpenseTypes1793351626145 } from '@/database/migrations/1793351626145-CreateExpenseTypes.js'
import { NameExpenseTypesPrimaryKey1793353278841 } from '@/database/migrations/1793353278841-NameExpenseTypesPrimaryKey.js'
import { CreateExpenseReports1795613331721 } from '@/database/migrations/1795613331721-CreateExpenseReports.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { CreateAuthSessionsAndRefreshTokens1797391945077 } from '@/database/migrations/1797391945077-CreateAuthSessionsAndRefreshTokens.js'
import { AddEmployeeInitialPasswordStatus1797498204967 } from '@/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.js'
import { AuthSessionEntity } from '@/modules/auth/auth-session.entity.js'
import { RefreshTokenEntity } from '@/modules/auth/refresh-token.entity.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'
import { insertLegacyDepartment } from './support/legacy-department.js'

type Credentials = { accessToken: string; cookie: string }

describe('首次改密接口的并发与回滚（PostgreSQL）', () => {
  const schema = `w04_password_${randomUUIDv7().replaceAll('-', '')}`
  const db = new DataSource({
    type: 'postgres',
    ...readTestDatabaseConnection(process.env),
    schema,
    // 每条连接都只使用本套测试的表，表锁和故障注入不能影响其他用例或演示数据。
    extra: { options: `-c search_path=${schema} -c lock_timeout=7000` },
    synchronize: false,
    entities: [
      DepartmentEntity,
      EmployeeEntity,
      AuthSessionEntity,
      RefreshTokenEntity,
      ExpenseTypeEntity,
      ExpenseReportEntity,
      ExpenseReportItemEntity,
    ],
    migrations: [
      CreateExpenseTypes1793351626145,
      NameExpenseTypesPrimaryKey1793353278841,
      CreateExpenseReports1795613331721,
      CreateDepartmentsAndEmployees1797058223246,
      CreateAuthSessionsAndRefreshTokens1797391945077,
      AddEmployeeInitialPasswordStatus1797498204967,
    ],
  })
  const departmentId = randomUUIDv7()
  const original = randomBytes(18).toString('hex')
  const next = randomBytes(10).toString('hex') + 'Aa1!'
  const alternate = randomBytes(10).toString('hex') + 'Bb2!'
  let app: INestApplication<App>
  let created = false
  let passwordHash: string
  let employeeId: string
  let uid: string
  let desktop: Credentials
  let phone: Credentials

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('连库测试要求 NODE_ENV=test')
    await db.initialize()
    await db.query(`CREATE SCHEMA "${schema}"`)
    created = true
    expect(await db.query('SELECT current_schema() AS name')).toEqual([{ name: schema }])
    await db.runMigrations()
    await insertLegacyDepartment(db.manager, departmentId)
    passwordHash = await hashPassword(original)
    const { AppModule } = await import('@/app.module.js')
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getDataSourceToken())
      .useValue(db)
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
    configureApp(app)
    await app.listen(0, '127.0.0.1')
  })

  beforeEach(async () => {
    employeeId = randomUUIDv7()
    uid = randomUUIDv7()
    await db.manager.insert(EmployeeEntity, {
      id: employeeId,
      uid,
      departmentId,
      userName: '测试员工',
      passwordHash,
    })
    desktop = credentials(await login(original), false)
    phone = credentials(await login(original), false)
  })

  afterAll(async () => {
    try {
      if (created) await db.query(`DROP SCHEMA "${schema}" CASCADE`)
    } finally {
      await app?.close()
      if (db.isInitialized) await db.destroy()
    }
  })

  function login(password: string) {
    return request(app.getHttpServer()).post('/api/v1/auth/login').send({ uid, password })
  }

  function change(device: Credentials, newPassword: string) {
    return request(app.getHttpServer())
      .post('/api/v1/auth/changePassword')
      .set('Authorization', `Bearer ${device.accessToken}`)
      .set('Cookie', device.cookie)
      .send({ oldPassword: original, newPassword })
  }

  function refresh(device: Credentials) {
    return request(app.getHttpServer()).post('/api/v1/auth/refresh').set('Cookie', device.cookie)
  }

  function drafts(device: Credentials) {
    return request(app.getHttpServer())
      .get('/api/v1/expense-reports')
      .set('Authorization', `Bearer ${device.accessToken}`)
  }

  // 分别保留每次响应的凭证，避免自动更新 Cookie 后无法重放旧会话。
  function credentials(response: request.Response, changed: boolean): Credentials {
    expect(response.status).toBe(200)
    expect(response.body.data.hasChangedInitialPassword).toBe(changed)
    const accessToken: unknown = response.body.data.accessToken
    const cookies: unknown = response.headers['set-cookie']
    if (
      typeof accessToken !== 'string' ||
      !Array.isArray(cookies) ||
      typeof cookies[0] !== 'string'
    ) {
      throw new Error('缺少访问凭证或刷新 Cookie')
    }
    const [cookie, ...attributes] = cookies[0].split('; ')
    expect(cookie.startsWith('refresh_token=') && attributes.includes('HttpOnly')).toBe(true)
    return { accessToken, cookie }
  }

  function expectFailure(response: request.Response, status: number) {
    expect(response.status).toBe(status)
    expect(response.body.code).toBe(status)
    expect(Object.hasOwn(response.body, 'data')).toBe(false)
    expect(Object.hasOwn(response.headers, 'set-cookie')).toBe(false)
  }

  // PID（Process ID，进程编号）标识数据库连接。确认真正发生了锁等待，避免两条请求串行也通过。
  async function waitingFor(blocker: number) {
    return vi.waitFor(
      async () => {
        const rows = await db.query<{ pid: number }[]>(
          `SELECT pid FROM pg_stat_activity
           WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))`,
          [blocker],
        )
        expect(rows).toHaveLength(1)
        return rows[0].pid
      },
      { timeout: 2500, interval: 15 },
    )
  }

  async function overlap(first: request.Test, second: request.Test) {
    const pending: Promise<request.Response>[] = []
    try {
      await db.transaction(async (manager) => {
        // 暂停刷新凭证的写入。第一条请求已持有业务行锁，第二条必须等它提交或回滚。
        await manager.query('LOCK TABLE refresh_tokens IN SHARE MODE')
        const [holder] = await manager.query<{ pid: number }[]>('SELECT pg_backend_pid() AS pid')
        pending.push(Promise.resolve(first))
        const firstConnection = await waitingFor(holder.pid)
        pending.push(Promise.resolve(second))
        await waitingFor(firstConnection)
      })
    } finally {
      // 即使未观察到预期的阻塞关系，也要让已发出的请求结束，再清理测试空间。
      await Promise.allSettled(pending)
    }
    return Promise.all(pending)
  }

  async function expectChanged(winner: request.Response, extraOld?: Credentials) {
    const current = credentials(winner, true)
    expect(await db.manager.countBy(AuthSessionEntity, { employeeId, revokedAt: IsNull() })).toBe(1)
    const previous = [desktop, phone]
    if (extraOld) previous.push(extraOld)
    for (const old of previous) {
      expectFailure(await drafts(old), 401)
      expectFailure(await refresh(old), 401)
    }
    await drafts(current).expect(200)
    const renewed = credentials(await refresh(current), true)
    await drafts(renewed).expect(200)
    expectFailure(await login(original), 401)
    const signedIn = credentials(await login(next), true)
    await drafts(signedIn).expect(200)
  }

  it('两台设备提交不同密码，先拿锁的一台成功，另一台不能覆盖密码', async () => {
    const [winner, loser] = await overlap(change(desktop, next), change(phone, alternate))
    expectFailure(loser, 401)
    await expectChanged(winner)
    expectFailure(await login(alternate), 401)
  })

  describe.each(['旧密码登录', '同会话续期', '跨设备续期'])('与%s并发', (scenario) => {
    function concurrent() {
      if (scenario === '旧密码登录') return login(original)
      return refresh(scenario === '同会话续期' ? desktop : phone)
    }

    it('改密先提交，排队的请求返回 401 且不改写 Cookie', async () => {
      const [winner, denied] = await overlap(change(desktop, next), concurrent())
      expectFailure(denied, 401)
      await expectChanged(winner)
    })

    it('改密后提交，先签发的旧会话凭证也失效', async () => {
      const [earlier, winner] = await overlap(concurrent(), change(desktop, next))
      await expectChanged(winner, credentials(earlier, false))
    })
  })

  async function snapshot() {
    const employee = await db.manager.findOneOrFail(EmployeeEntity, {
      where: { id: employeeId },
      select: { passwordHash: true, hasChangedInitialPassword: true },
    })
    const sessions = await db.manager.find(AuthSessionEntity, {
      where: { employeeId },
      order: { id: 'ASC' },
    })
    const tokens = await db.manager.find(RefreshTokenEntity, {
      where: { sessionId: In(sessions.map((session) => session.id)) },
      order: { id: 'ASC' },
    })
    return { employee, sessions, tokens }
  }

  async function rejectFirstInsert(stage: '刷新凭证写入' | '事务提交') {
    // 序号不会随事务回滚。第一个请求失败后，正在排队的第二个请求仍能正常提交。
    await db.query('CREATE SEQUENCE IF NOT EXISTS change_attempt')
    await db.query('ALTER SEQUENCE change_attempt RESTART')
    const deferred = stage === '事务提交'
    const sqlState = deferred ? 'P4002' : 'P4001'
    // 只有已改密、已撤销两个旧会话且新会话已写入时才抛出指定错误，排除其他 500。
    await db.query(`
      CREATE OR REPLACE FUNCTION fail_change() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF nextval('change_attempt') = 1 AND EXISTS (
          SELECT 1 FROM auth_sessions s JOIN employees e ON e.id = s.employee_id
          WHERE s.id = NEW.session_id AND s.revoked_at IS NULL AND e.has_changed_initial_password
            AND (SELECT count(*) FROM auth_sessions WHERE employee_id = e.id AND revoked_at IS NOT NULL) = 2
        ) THEN
          RAISE EXCEPTION '模拟改密失败' USING ERRCODE = '${sqlState}';
        END IF;
        RETURN NEW;
      END;
      $$`)
    await db.query(`CREATE CONSTRAINT TRIGGER reject_change AFTER INSERT ON refresh_tokens
      DEFERRABLE INITIALLY ${deferred ? 'DEFERRED' : 'IMMEDIATE'}
      FOR EACH ROW EXECUTE FUNCTION fail_change()`)
    return sqlState
  }

  it('电脑提交失败并回滚，正在等待的手机仍能改密，只有手机设置的密码生效', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
    try {
      const sqlState = await rejectFirstInsert('事务提交')
      const [failed, winner] = await overlap(change(desktop, alternate), change(phone, next))
      expectFailure(failed, 500)
      const requestId = failed.get('X-Request-Id')
      expect(isDeepStrictEqual(log.mock.calls, [[{ requestId, sqlState }]])).toBe(true)
      await expectChanged(winner)
      expectFailure(await login(alternate), 401)
    } finally {
      log.mockRestore()
      await db.query('DROP TRIGGER IF EXISTS reject_change ON refresh_tokens')
    }
  })

  it.each(['凭证签发', '刷新凭证写入', '事务提交'] as const)(
    '%s失败时完整回滚，原设备可继续改密',
    async (stage) => {
      const before = await snapshot()
      expect(before.sessions.length).toBe(2)
      expect(before.tokens.length).toBe(2)
      const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
      try {
        const signing = stage === '凭证签发'
        const sign = vi.spyOn(app.get(JwtService), 'signAsync')
        const sqlState = signing ? undefined : await rejectFirstInsert(stage)
        if (signing) sign.mockRejectedValueOnce(new Error('模拟签发失败'))
        const failed = await change(desktop, next)
        expectFailure(failed, 500)
        expect(sign.mock.calls.length).toBe(signing ? 1 : 2)
        const requestId = failed.get('X-Request-Id')
        const expected = signing ? { requestId, error: 'internal' } : { requestId, sqlState }
        expect(isDeepStrictEqual(log.mock.calls, [[expected]])).toBe(true)
      } finally {
        vi.restoreAllMocks()
        await db.query('DROP TRIGGER IF EXISTS reject_change ON refresh_tokens')
      }
      // 快照包含密码和凭证哈希，失败时只输出是否一致。
      expect(isDeepStrictEqual(await snapshot(), before)).toBe(true)
      expectFailure(await login(next), 401)
      credentials(await login(original), false)
      for (const device of [desktop, phone]) {
        const denied = await drafts(device).expect(403)
        expect(denied.body.code).toBe(40301)
        credentials(await refresh(device), false)
      }
      credentials(await change(desktop, next), true)
    },
  )
})
