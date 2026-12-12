import { randomUUIDv7 } from 'node:crypto'
import { ConflictException } from '@nestjs/common'
import { DataSource, In } from 'typeorm'
import { readTestDatabaseConnection } from '@/config/test-database.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'
import { ExpenseTypesService } from '@/modules/expense-types/expense-types.service.js'

// 并发写入要分别提交才能互相看见，不能像金额用例那样包在一个事务里回滚。
// 每条用例用带随机标记的名称，结束后按名称删除，不碰库里的其他数据。
describe('报销类型写入（PostgreSQL）', () => {
  const db = new DataSource({
    type: 'postgres',
    ...readTestDatabaseConnection(process.env),
    entities: [ExpenseTypeEntity],
    synchronize: false,
  })
  let service: ExpenseTypesService
  let names: string[]

  // varchar(20)：标记 8 位，前缀和序号留出余量
  function testName(label: string): string {
    const name = `${label}-${randomUUIDv7().slice(-8)}`
    names.push(name)
    return name
  }

  const nameTaken = expect.objectContaining({
    constructor: ConflictException,
    response: { code: 40901, message: '名称已存在' },
  })

  async function countByName(name: string): Promise<number> {
    return db.getRepository(ExpenseTypeEntity).countBy({ name })
  }

  beforeAll(async () => {
    await db.initialize()
  })

  beforeEach(() => {
    names = []
    service = new ExpenseTypesService(db.getRepository(ExpenseTypeEntity))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    if (names.length > 0) {
      await db.getRepository(ExpenseTypeEntity).delete({ name: In(names) })
    }
  })

  afterAll(async () => {
    if (db.isInitialized) await db.destroy()
  })

  it('预查重：新增已存在的名称返回重名错误', async () => {
    const name = testName('查重')
    await service.create({ name })

    await expect(service.create({ name })).rejects.toEqual(nameTaken)
    expect(await countByName(name)).toBe(1)
  })

  it('读取后另一请求已停用并改了说明，改名不能把这两列覆盖回去', async () => {
    const repository = db.getRepository(ExpenseTypeEntity)
    const { id } = await service.create({ name: testName('原名') })
    const name = testName('改名')
    // 固定两个请求的交错顺序，避免靠延时猜测谁先提交。
    vi.spyOn(repository, 'existsBy').mockImplementationOnce(async () => {
      await repository.update({ id }, { enabled: false, description: '新说明' })
      return false
    })

    const saved = await service.update(id, { name })
    const expected = { name, enabled: false, description: '新说明' }
    expect(await repository.findOneByOrFail({ id })).toMatchObject(expected)
    expect(saved).toMatchObject(expected)
  })

  it('停用只修改启用状态，保留并发改名，重复停用不刷新修改时间', async () => {
    const repository = db.getRepository(ExpenseTypeEntity)
    const { id } = await service.create({ name: testName('停用前') })
    const name = testName('停用后')
    const snapshot = await repository.findOneByOrFail({ id })
    await repository.update({ id }, { name })
    // 模拟停用请求刚读到旧名称时，改名请求已先提交。
    vi.spyOn(repository, 'findOneBy').mockResolvedValueOnce(snapshot)

    const saved = await service.disable(id)
    expect(await repository.findOneByOrFail({ id })).toMatchObject({ name, enabled: false })
    expect(saved).toMatchObject({ name, enabled: false })
    expect(await service.disable(id)).toEqual(saved)
  })

  it('唯一约束：跳过预查重后新增撞到约束，也返回重名错误', async () => {
    const name = testName('约束')
    await service.create({ name })
    // 模拟并发时两边都查到"不存在"的情况，确定性地走到数据库唯一约束
    const repository = db.getRepository(ExpenseTypeEntity)
    vi.spyOn(repository, 'existsBy').mockResolvedValue(false)
    service = new ExpenseTypesService(repository)

    await expect(service.create({ name })).rejects.toEqual(nameTaken)
    expect(await countByName(name)).toBe(1)
  })

  it('唯一约束：跳过预查重后改名撞到约束，也返回重名错误且原名不变', async () => {
    const taken = testName('已有')
    await service.create({ name: taken })
    const other = await service.create({ name: testName('改名') })
    const repository = db.getRepository(ExpenseTypeEntity)
    vi.spyOn(repository, 'existsBy').mockResolvedValue(false)
    service = new ExpenseTypesService(repository)

    await expect(service.update(other.id, { name: taken })).rejects.toEqual(nameTaken)
    const reloaded = await repository.findOneByOrFail({ id: other.id })
    expect(reloaded.name).toBe(other.name)
  })

  it('并发新增同名：只有一个成功，其余都返回重名错误，库里只留一条', async () => {
    const name = testName('并发')

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => service.create({ name })),
    )

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.filter((result) => result.status === 'rejected')
    expect(rejected).toHaveLength(4)
    for (const result of rejected) {
      expect(result.reason).toEqual(nameTaken)
    }
    expect(await countByName(name)).toBe(1)
  })
})
