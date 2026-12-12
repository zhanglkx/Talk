import { randomUUIDv7 } from 'node:crypto'
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Not, Repository, type EntityManager } from 'typeorm'
import { isUniqueViolation } from '@/common/database/unique-violation.js'
import type { CreateExpenseTypeDto } from '@/modules/expense-types/dto/create-expense-type.dto.js'
import type { UpdateExpenseTypeDto } from '@/modules/expense-types/dto/update-expense-type.dto.js'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'

const NAME_UNIQUE_CONSTRAINT = 'uq_expense_types_name'
const EXPENSE_TYPE_NOT_FOUND = 40401
const EXPENSE_TYPE_NAME_TAKEN = 40901

// 预查重和数据库唯一约束两条路径返回同一个错误，调用方不用区分
function nameTakenError(): ConflictException {
  return new ConflictException({ code: EXPENSE_TYPE_NAME_TAKEN, message: '名称已存在' })
}

// 并发提交同名时，两边的预查重都可能通过，后写入的一方会撞上唯一约束，这里把它转成重名错误
async function rethrowNameTaken<T>(write: Promise<T>): Promise<T> {
  try {
    return await write
  } catch (error) {
    if (isUniqueViolation(error, NAME_UNIQUE_CONSTRAINT)) {
      throw nameTakenError()
    }
    throw error
  }
}

// 报销类型的业务规则都写在这里；读写数据库通过 TypeORM 的 Repository，Controller 不直接碰数据库
@Injectable()
export class ExpenseTypesService {
  constructor(
    @InjectRepository(ExpenseTypeEntity)
    private readonly expenseTypes: Repository<ExpenseTypeEntity>,
  ) {}

  findAll(): Promise<ExpenseTypeEntity[]> {
    // 只按创建时间排，同一时刻创建的两条顺序不固定；再按 id 排一次，顺序才稳定
    return this.expenseTypes.find({ order: { createdAt: 'DESC', id: 'DESC' } })
  }

  async create(dto: CreateExpenseTypeDto): Promise<ExpenseTypeEntity> {
    await this.assertNameAvailable(dto.name)
    // 只取 name、description：请求体里多传的 id、enabled、时间一律不用，免得客户端改掉不该改的字段
    const expenseType = this.expenseTypes.create({
      id: randomUUIDv7(),
      name: dto.name,
      description: dto.description ?? '',
      enabled: true,
    })
    // 用 insert 而不是 save：save 遇到已经带着 id 的对象，会先查一次库，判断该插入还是更新
    await rethrowNameTaken(this.expenseTypes.insert(expenseType))
    return expenseType
  }

  async update(id: string, dto: UpdateExpenseTypeDto): Promise<ExpenseTypeEntity> {
    const expenseType = await this.findByIdOrThrow(id)
    const changes: UpdateExpenseTypeDto = {}
    if (dto.name !== undefined && dto.name !== expenseType.name) {
      await this.assertNameAvailable(dto.name, id)
      changes.name = dto.name
    }
    if (dto.description !== undefined && dto.description !== expenseType.description) {
      changes.description = dto.description
    }
    if (Object.keys(changes).length === 0) return expenseType

    // 读取后另一请求可能已经停用类型。整行 save 会把旧的 enabled 也写回去。
    // 只更新本次修改的列，再回读数据库里的状态和 updatedAt。
    await rethrowNameTaken(this.expenseTypes.update({ id }, changes))
    return this.findByIdOrThrow(id)
  }

  disable(id: string): Promise<ExpenseTypeEntity> {
    return this.setEnabled(id, false)
  }

  enable(id: string): Promise<ExpenseTypeEntity> {
    return this.setEnabled(id, true)
  }

  // 已经是目标状态就直接返回、不报错：连点两次或者网络重试，结果都一样（幂等）
  private async setEnabled(id: string, enabled: boolean): Promise<ExpenseTypeEntity> {
    const expenseType = await this.findByIdOrThrow(id)
    if (expenseType.enabled === enabled) {
      return expenseType
    }
    // 把原状态也放进 UPDATE 条件，并发的相同操作只有一次会刷新修改时间。
    await this.expenseTypes.update({ id, enabled: !enabled }, { enabled })
    return this.findByIdOrThrow(id)
  }

  private async findByIdOrThrow(id: string): Promise<ExpenseTypeEntity> {
    const expenseType = await this.expenseTypes.findOneBy({ id })
    if (!expenseType) {
      throw new NotFoundException({ code: EXPENSE_TYPE_NOT_FOUND, message: '报销类型不存在' })
    }
    return expenseType
  }

  // 先查重，常见情况下直接给出 409，不必等写入失败。两个请求同时提交时都会查到"不存在"，
  // 这时由数据库唯一约束兜底，rethrowNameTaken 把冲突转成同一个 409
  private async assertNameAvailable(name: string, excludeId?: string): Promise<void> {
    const taken = await this.expenseTypes.existsBy(
      excludeId === undefined ? { name } : { name, id: Not(excludeId) },
    )
    if (taken) {
      throw nameTakenError()
    }
  }

  // 必须传入调用方事务的 manager，FOR SHARE 锁才会持有到那个事务结束。
  findByIdsForShare(
    manager: EntityManager,
    ids: string[],
  ): Promise<Pick<ExpenseTypeEntity, 'id' | 'enabled'>[]> {
    // 多条明细可能共用一种报销类型。批量查询时，每个类型 ID 只需传一次。
    const uniqueIds = [...new Set(ids)]

    return manager.find(ExpenseTypeEntity, {
      select: { id: true, enabled: true },
      where: { id: In(uniqueIds) },
      // PostgreSQL 用 FOR SHARE 锁住查到的类型行。其他请求仍可读取，停用这些类型则要等本事务结束。
      lock: { mode: 'pessimistic_read' },
    })
  }
}
