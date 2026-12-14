import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { HttpException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { DataSource } from 'typeorm'
import { hashPassword } from '@/common/security/password-hash.js'
import { readJwtConfig } from '@/config/environment.js'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { CreateDepartmentsAndEmployees1797058223246 } from '@/database/migrations/1797058223246-CreateDepartmentsAndEmployees.js'
import { AuthService } from '@/modules/auth/auth.service.js'
import { DepartmentEntity } from '@/modules/organization/department.entity.js'
import { EmployeeEntity } from '@/modules/organization/employee.entity.js'

describe('登录服务的员工查询和密码验证（PostgreSQL）', () => {
  // 服务会自己开启事务，连接池里的每个连接都要指向同一个隔离空间。
  const schema = `w03_auth_${randomUUIDv7().replaceAll('-', '')}`
  const db = new DataSource({
    type: 'postgres',
    ...readTestDatabaseConnection(process.env),
    entities: [DepartmentEntity, EmployeeEntity],
    synchronize: false,
    schema,
    extra: { options: `-c search_path=${schema}` },
  })
  const { secret, expiresIn } = readJwtConfig(process.env)
  const service = new AuthService(db, new JwtService({ secret, signOptions: { expiresIn } }))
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

  it('启用员工用带首尾空格的原密码登录，凭证标识数据库中的员工主键', async () => {
    const token = await service.login(activeUid, password)
    const verifier = new JwtService({ secret })
    const claims = await verifier.verifyAsync<{ sub: string; iat: number; exp: number }>(token)
    expect(claims.sub).toBe(activeId)
    expect(claims.exp - claims.iat).toBe(expiresIn)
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
