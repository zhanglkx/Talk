import { randomUUIDv7 } from 'node:crypto'
import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { In, ILike, type DataSource, type EntityManager, type FindOptionsWhere } from 'typeorm'
import type { CreateExpenseReportDto } from '@/modules/expense-reports/dto/create-expense-report.dto.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { sumExpenseReportCents } from '@/modules/expense-reports/expense-report-total.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { isValidExpenseDate } from '@/modules/expense-reports/expense-report-date.js'
import { toValidationException } from '@/common/validation/validation-exception.js'
import { ExpenseTypesService } from '@/modules/expense-types/expense-types.service.js'
import type { UpdateExpenseReportDto } from '@/modules/expense-reports/dto/update-expense-report.dto.js'
import type { GetExpenseReportDto } from '@/modules/expense-reports/dto/get-expense-report.dto.js'

const EXPENSE_REPORT_NOT_FOUND = 40402

@Injectable()
export class ExpenseReportsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly expenseTypesService: ExpenseTypesService,
  ) {}

  /**
   * 创建报销草稿，在同一事务中保存报销单和费用明细。
   *
   * @param applicantId 服务端确定的申请人 ID，用于记录这张报销单属于谁。
   * @param dto 请求体中的报销事由和费用明细。
   * @returns 已保存的草稿详情，包含报销单 ID、状态、总金额（分）和各条明细。
   */
  async create(applicantId: string, dto: CreateExpenseReportDto) {
    const reportId = randomUUIDv7()

    const today = new Date()

    const items = dto.items.map((item, index) => {
      const bool = isValidExpenseDate(item.incurredOn, today)

      if (!bool) {
        throw toValidationException([
          {
            path: ['items', index, 'incurredOn'],
            message: '请填写有效的费用日期，范围为北京时间今天及之前 90 天',
          },
        ])
      }

      return {
        ...item,
        id: randomUUIDv7(),
        reportId,
        position: index + 1,
      }
    })

    const typeIds = items.map((item) => item.expenseTypeId)

    // transaction 开启事务，manager 负责这次事务里的读写。回调中途抛错时，已写入的数据会一起回滚。
    return this.dataSource.transaction(async (manager) => {
      // 把回调里的 manager 传给查询，让类型上的锁一直持有到整张草稿提交或回滚。
      const types = await this.expenseTypesService.findByIdsForShare(manager, typeIds)
      const enabledById = new Map(types.map((type) => [type.id, type.enabled]))

      // 停用的类型不能用于新明细（ADR 0001）；查不到的 ID 也在这里拦下，避免写入时撞外键变成 500。
      const index = items.findIndex((item) => enabledById.get(item.expenseTypeId) !== true)
      if (index !== -1) {
        throw toValidationException([
          {
            path: ['items', index, 'expenseTypeId'],
            message: '请选择已启用的报销类型',
          },
        ])
      }

      // 先保存报销单。总金额由服务端把各条明细的金额按“分”相加得到。
      await manager.insert(ExpenseReportEntity, {
        id: reportId,
        applicantId,
        reason: dto.reason,
        status: 'draft',
        totalCents: sumExpenseReportCents(items),
      })
      // 再批量保存明细，每条明细通过 reportId 关联到刚写入的报销单。
      await manager.insert(ExpenseReportItemEntity, items)

      return this.findDetailOrThrow(manager, applicantId, reportId)
    })
  }

  async findOne(applicantId: string, reportId: string) {
    return this.findDetailOrThrow(this.dataSource.manager, applicantId, reportId)
  }

  /**
   * 按完整表单保存申请人自己的草稿。带原明细 ID 的行原地更新，无 ID 的行新增，
   * 没有提交的旧行移除。单据和明细在同一事务里保存，写到一半失败会一起回滚。
   */
  async update(applicantId: string, reportId: string, dto: UpdateExpenseReportDto) {
    // 每次保存只取一次时间，即使执行期间跨过北京时间零点，各行也用同一个日期范围。
    const now = new Date()

    return this.dataSource.transaction(async (manager) => {
      // 先锁单据再读明细，让同一张草稿的后续保存等前一笔事务结束后再核对旧行。
      const report = await manager.findOne(ExpenseReportEntity, {
        where: { id: reportId, applicantId, status: 'draft' },
        lock: { mode: 'pessimistic_write' },
      })

      if (!report) {
        throw new NotFoundException({
          code: EXPENSE_REPORT_NOT_FOUND,
          message: '草稿不存在',
        })
      }

      // 找出这张草稿的全部明细  数据库里面存的旧的数据
      const oldItems = await manager.find(ExpenseReportItemEntity, {
        where: { reportId: report.id },
      })
      // 数据库里面存的旧的数据
      const oldById = new Map(oldItems.map((item) => [item.id, item]))
      // 这次提交里带了 id 的明细，也就是用户保留下来的旧行
      const keptIds = new Set<string>()

      // 逐行校验日期和明细 id。任一行不合法就整单拒绝，不会跳过坏行继续保存。
      // 全部通过时 rows 与表单一一对应：带 id 且能对上旧行的稍后更新，没有 id 的稍后新增。
      const rows = dto.items.map((item, index) => {
        if (!isValidExpenseDate(item.incurredOn, now)) {
          throw toValidationException([
            {
              path: ['items', index, 'incurredOn'],
              message: '请填写有效的费用日期，范围为北京时间今天及之前 90 天',
            },
          ])
        }

        // UUID 大小写等价，统一为小写后再查旧行和判重。类型 ID 比较也用同一种写法。
        const id = item.id?.toLowerCase()
        const oldItem = id === undefined ? undefined : oldById.get(id)

        // keptIds 记下本次请求已经认领过的旧明细。旧行里没有这个 id，或同一个 id 再次出现，都拒绝整单。
        if (id !== undefined) {
          if (!oldItem || keptIds.has(id)) {
            throw toValidationException([
              {
                path: ['items', index, 'id'],
                message: '明细不属于当前草稿或重复提交',
              },
            ])
          }
          // 记下本次请求已经认领过的旧明细
          keptIds.add(id)
        }

        return {
          index,
          oldItem,
          values: {
            expenseTypeId: item.expenseTypeId.toLowerCase(),
            amountCents: item.amountCents,
            incurredOn: item.incurredOn,
            description: item.description,
            // 详情按 position 排序，从 1 开始记录这次表单里的顺序。
            position: index + 1,
          },
        }
      })

      // 原明细可以保留已停用的原类型，避免管理员停用类型后旧草稿无法保存。
      // 所以只挑出类型和保存前不一样的行（新加的行没有旧类型，也算在内）。
      const rowsToCheck = rows.filter(
        ({ oldItem, values }) => oldItem?.expenseTypeId !== values.expenseTypeId,
      )
      // 报销类型变化的行和新加的行，类型都要是已经启用的类型
      if (rowsToCheck.length > 0) {
        const typeIds = [...new Set(rowsToCheck.map(({ values }) => values.expenseTypeId))]
        // 在同一个事务中加共享锁，避免类型刚通过检查就被另一个请求停用。
        const types = await this.expenseTypesService.findByIdsForShare(manager, typeIds)
        const enabledById = new Map(types.map((type) => [type.id, type.enabled]))
        const invalidRow = rowsToCheck.find(
          ({ values }) => enabledById.get(values.expenseTypeId) !== true,
        )

        if (invalidRow) {
          throw toValidationException([
            {
              path: ['items', invalidRow.index, 'expenseTypeId'],
              message: '请选择已启用的报销类型',
            },
          ])
        }
      }

      // 校验完再写库。总额由服务端按这次保存的全部明细以整数分重算。
      // UPDATE expense_report SET reason = ?, total_cents = ? WHERE id = ?
      await manager.update(
        ExpenseReportEntity,
        { id: report.id },
        {
          reason: dto.reason,
          totalCents: sumExpenseReportCents(dto.items),
        },
      )
      // 找出被删掉的明细
      const removedIds = oldItems.filter(({ id }) => !keptIds.has(id)).map(({ id }) => id)
      if (removedIds.length > 0) {
        await manager.delete(ExpenseReportItemEntity, {
          reportId: report.id,
          // 对应 SQL 里的 IN (...)，表示 id 等于列表中任意一个就删除。好处是一条语句删掉多行，不用循环一行一行删。
          id: In(removedIds),
        })
      }

      for (const { oldItem, values } of rows) {
        // 如果是旧的
        if (oldItem) {
          await manager.update(
            ExpenseReportItemEntity,
            { id: oldItem.id, reportId: report.id },
            values,
          )
        } else {
          //新的
          await manager.insert(ExpenseReportItemEntity, {
            ...values,
            id: randomUUIDv7(),
            reportId: report.id,
          })
        }
      }

      // 用同一个事务的 manager 回读刚保存的数据，返回实际顺序和服务端分配的新明细 ID。
      return this.findDetailOrThrow(manager, applicantId, report.id)
    })
  }

  async findAll(applicantId: string, options: GetExpenseReportDto) {
    const { page, pageSize, keyword } = options

    const where: FindOptionsWhere<ExpenseReportEntity> = {
      applicantId,
      status: 'draft',
    }

    const searchTerm = keyword?.trim()

    if (searchTerm) {
      const escaped = searchTerm.replace(/[%_\\]/g, (char) => `\\${char}`)
      where.reason = ILike(`%${escaped}%`)
    }

    const [items, total] = await this.dataSource.manager.findAndCount(ExpenseReportEntity, {
      where,
      select: {
        id: true,
        reason: true,
        status: true,
        totalCents: true,
        createdAt: true,
        updatedAt: true,
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    })

    return {
      items,
      total,
      page,
      pageSize,
    }
  }

  /**
   * 给它一张单的 ID 和申请人，它从数据库查出这张草稿，
   * 连同全部明细和每条明细的类型，整理成接口要返回的格式；查不到就抛出 404
   * @param manager 数据库连接
   * @param applicantId 申请人ID
   * @param reportId 要查询的报销单 ID
   * @returns 报销单详情
   */
  private async findDetailOrThrow(manager: EntityManager, applicantId: string, reportId: string) {
    const report = await manager
      .createQueryBuilder(ExpenseReportEntity, 'report')
      // 关联明细表 expense_report_items，用外键 item.report_id 匹配报销单主键 report.id。
      .innerJoinAndSelect('report.items', 'item')
      // 关联类型表 expense_types，用外键 item.expense_type_id 匹配类型主键 expenseType.id。
      .innerJoinAndSelect('item.expenseType', 'expenseType')
      .where('report.id = :reportId', { reportId })
      .andWhere('report.applicantId = :applicantId', { applicantId })
      .andWhere('report.status = :status', { status: 'draft' })
      .orderBy('item.position', 'ASC')
      .addOrderBy('item.id', 'ASC')
      // 查不到时，getOne() 返回 null，getOneOrFail() 会抛出 TypeORM 的 EntityNotFoundError。
      // 这里用 getOne()，由下方统一返回 HTTP 404 和业务码 40402。
      .getOne()

    if (!report) {
      throw new NotFoundException({ code: EXPENSE_REPORT_NOT_FOUND, message: '草稿不存在' })
    }

    return {
      id: report.id,
      reason: report.reason,
      status: report.status,
      totalCents: report.totalCents,
      createdAt: report.createdAt.toISOString(),
      updatedAt: report.updatedAt.toISOString(),
      items: report.items.map(({ id, expenseType, amountCents, incurredOn, description }) => ({
        id,
        expenseType: {
          id: expenseType.id,
          name: expenseType.name,
          enabled: expenseType.enabled,
        },
        amountCents,
        incurredOn,
        description,
      })),
    }
  }
}
