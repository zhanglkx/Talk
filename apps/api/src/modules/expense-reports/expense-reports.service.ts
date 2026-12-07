import { randomUUIDv7 } from 'node:crypto'
import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { In, type DataSource, type EntityManager } from 'typeorm'
import type { CreateExpenseReportDto } from '@/modules/expense-reports/dto/create-expense-report.dto.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { sumExpenseReportCents } from '@/modules/expense-reports/expense-report-total.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { isValidExpenseDate } from '@/modules/expense-reports/expense-report-date.js'
import { toValidationException } from '@/common/validation/validation-exception.js'
import { ExpenseTypesService } from '@/modules/expense-types/expense-types.service.js'
import type { UpdateExpenseReportDto } from '@/modules/expense-reports/dto/update-expense-report.dto.js'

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

  async update(applicantId: string, reportId: string, dto: UpdateExpenseReportDto) {
    const now = new Date()

    return this.dataSource.transaction(async (manager) => {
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

      const oldItems = await manager.find(ExpenseReportItemEntity, {
        where: { reportId: report.id },
      })
      const oldById = new Map(oldItems.map((item) => [item.id, item]))
      const keptIds = new Set<string>()

      const rows = dto.items.map((item, index) => {
        if (!isValidExpenseDate(item.incurredOn, now)) {
          throw toValidationException([
            {
              path: ['items', index, 'incurredOn'],
              message: '请填写有效的费用日期，范围为北京时间今天及之前 90 天',
            },
          ])
        }

        const id = item.id?.toLowerCase()
        const oldItem = id === undefined ? undefined : oldById.get(id)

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

        return {
          index,
          oldItem,
          values: {
            expenseTypeId: item.expenseTypeId.toLowerCase(),
            amountCents: item.amountCents,
            incurredOn: item.incurredOn,
            description: item.description,
            position: index + 1,
          },
        }
      })

      // 原行保留原类型时，即使类型后来停用，也可以继续保存。
      const rowsToCheck = rows.filter(
        ({ oldItem, values }) => oldItem?.expenseTypeId !== values.expenseTypeId,
      )
      if (rowsToCheck.length > 0) {
        const typeIds = [...new Set(rowsToCheck.map(({ values }) => values.expenseTypeId))]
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

      await manager.update(
        ExpenseReportEntity,
        { id: report.id },
        {
          reason: dto.reason,
          totalCents: sumExpenseReportCents(dto.items),
        },
      )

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

      return this.findDetailOrThrow(manager, applicantId, report.id)
    })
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
