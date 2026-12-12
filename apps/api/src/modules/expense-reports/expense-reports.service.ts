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

// 新建和编辑共用可写字段。编辑请求中的明细 ID 只用来核对归属，不允许写入主键。
function prepareItemValues(
  item: CreateExpenseReportDto['items'][number],
  index: number,
  now: Date,
) {
  if (!isValidExpenseDate(item.incurredOn, now)) {
    throw toValidationException([
      {
        path: ['items', index, 'incurredOn'],
        message: '请填写有效的费用日期，范围为北京时间今天及之前 90 天',
      },
    ])
  }

  return {
    // PostgreSQL 返回小写 UUID，而 JS 比较字符串时区分大小写。先统一再核对启用状态。
    expenseTypeId: item.expenseTypeId.toLowerCase(),
    amountCents: item.amountCents,
    incurredOn: item.incurredOn,
    description: item.description,
    position: index + 1,
  }
}

@Injectable()
export class ExpenseReportsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly expenseTypesService: ExpenseTypesService,
  ) {}

  async create(applicantId: string, dto: CreateExpenseReportDto) {
    const reportId = randomUUIDv7()
    // 日期校验不需要查库，先检查整张表单，避免无效请求占用数据库连接。
    const now = new Date()
    const items = dto.items.map((item, index) => ({
      ...prepareItemValues(item, index, now),
      id: randomUUIDv7(),
      reportId,
    }))

    // 回调里的读写共用同一个事务。哪怕最后一条明细写入失败，单据和前面的明细也会一起回滚。
    return this.dataSource.transaction(async (manager) => {
      await this.assertEnabledTypes(manager, items)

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

      // 只在当前草稿里匹配明细，避免误改其他单据上的行。
      const oldItems = await manager.find(ExpenseReportItemEntity, {
        where: { reportId: report.id },
      })
      const oldById = new Map(oldItems.map((item) => [item.id, item]))
      const keptIds = new Set<string>()

      const rows = dto.items.map((item, index) => {
        const values = prepareItemValues(item, index, now)
        const id = item.id?.toLowerCase()
        const oldItem = id === undefined ? undefined : oldById.get(id)

        // 一个旧 ID 只能出现一次，否则总额会累加两次，而数据库只更新同一条明细。
        if (id !== undefined) {
          if (!oldItem || keptIds.has(id)) {
            throw toValidationException([
              {
                path: ['items', index, 'id'],
                message: '明细不属于当前草稿或重复提交',
              },
            ])
          }
          keptIds.add(id)
        }

        return { oldItem, values }
      })

      // 原行可保留后来停用的类型。只有新增行和更换类型的行需要检查启用状态。
      const itemsToCheck = rows
        .filter(({ oldItem, values }) => oldItem?.expenseTypeId !== values.expenseTypeId)
        .map(({ values }) => values)
      await this.assertEnabledTypes(manager, itemsToCheck)

      // 校验完再写库。总额由服务端按这次保存的全部明细以整数分重算。
      await manager.update(
        ExpenseReportEntity,
        { id: report.id },
        {
          reason: dto.reason,
          totalCents: sumExpenseReportCents(dto.items),
        },
      )
      // 编辑接口接收完整表单。旧行没出现在本次请求里，就表示用户将它移除了。
      const removedIds = oldItems.filter(({ id }) => !keptIds.has(id)).map(({ id }) => id)
      if (removedIds.length > 0) {
        await manager.delete(ExpenseReportItemEntity, {
          reportId: report.id,
          id: In(removedIds),
        })
      }

      for (const { oldItem, values } of rows) {
        if (oldItem) {
          await manager.update(
            ExpenseReportItemEntity,
            { id: oldItem.id, reportId: report.id },
            values,
          )
        } else {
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

    // 列表和总数共用申请人条件，防止分页总数包含其他人的草稿。
    const where: FindOptionsWhere<ExpenseReportEntity> = {
      applicantId,
      status: 'draft',
    }

    const searchTerm = keyword?.trim()

    if (searchTerm) {
      // ILIKE 把 % 和 _ 视作通配符，反斜杠用于转义。按用户输入的字面内容搜索时三者都要转义。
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

  private async assertEnabledTypes(
    manager: EntityManager,
    items: readonly Pick<ExpenseReportItemEntity, 'expenseTypeId' | 'position'>[],
  ) {
    if (items.length === 0) return

    // 用保存草稿的事务批量读类型。共享锁持有到事务结束，避免校验通过后类型立即被停用。
    const typeIds = items.map((item) => item.expenseTypeId)
    const types = await this.expenseTypesService.findByIdsForShare(manager, typeIds)
    const enabledIds = new Set(types.filter((type) => type.enabled).map((type) => type.id))
    const invalid = items.find((item) => !enabledIds.has(item.expenseTypeId))
    if (invalid) {
      // 编辑时已跳过部分旧行。用原表单行号定位，position 从 1 开始，表单下标从 0 开始。
      throw toValidationException([
        {
          path: ['items', invalid.position - 1, 'expenseTypeId'],
          message: '请选择已启用的报销类型',
        },
      ])
    }
  }

  // 单独查看详情时用默认 manager，保存后回读时用事务内的 manager 才能看到尚未提交的改动。
  private async findDetailOrThrow(manager: EntityManager, applicantId: string, reportId: string) {
    const report = await manager
      .createQueryBuilder(ExpenseReportEntity, 'report')
      .innerJoinAndSelect('report.items', 'item')
      // 类型可能改名或停用，详情始终显示查询时的名称和状态。
      .innerJoinAndSelect('item.expenseType', 'expenseType')
      .where('report.id = :reportId', { reportId })
      .andWhere('report.applicantId = :applicantId', { applicantId })
      .andWhere('report.status = :status', { status: 'draft' })
      .orderBy('item.position', 'ASC')
      .addOrderBy('item.id', 'ASC')
      .getOne()

    // 别人的草稿和不存在的 ID 共用一个响应，调用方无法据此判断单据是否存在。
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
