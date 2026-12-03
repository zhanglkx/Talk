import { randomUUIDv7 } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'
import type { CreateExpenseReportDto } from '@/modules/expense-reports/dto/create-expense-report.dto.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { sumExpenseReportCents } from '@/modules/expense-reports/expense-report-total.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { isValidExpenseDate } from '@/modules/expense-reports/expense-report-date.js'
import { toValidationException } from '@/common/validation/validation-exception.js'
import { ExpenseTypesService } from '@/modules/expense-types/expense-types.service.js'

@Injectable()
export class ExpenseReportsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly expenseTypesService: ExpenseTypesService,
  ) {}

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

      // 用本次事务的 manager 查询数据库。await 等查询完成，再把结果存进变量 report。
      const report = await manager
        // 输入一个要查询的表，并给这个表起个别名
        .createQueryBuilder(ExpenseReportEntity, 'report')
        // 沿着报销单的 items 关系找到它的明细，一起取回来。后面用 'item' 指代明细。
        .innerJoinAndSelect('report.items', 'item')
        // 再沿着每条明细的 expenseType 关系，把它对应的报销类型也取回来。
        .innerJoinAndSelect('item.expenseType', 'expenseType')
        // 只查刚保存的那张单。:reportId 是占位符，值来自前面生成的变量 reportId。
        .where('report.id = :reportId', { reportId })
        // 按明细的提交位置从小到大排（ASC），第 1 条在前，第 2 条在后。
        .orderBy('item.position', 'ASC')
        // 如果两条明细的位置相同，再按明细 ID 升序排，让先后顺序固定。
        .addOrderBy('item.id', 'ASC')
        // 执行查询，取回一张报销单及其明细。查不到就抛错，事务会撤销前面写入的单据和明细。
        .getOneOrFail()

      // 把查询结果整理成接口返回的草稿详情。回调返回后，TypeORM 成功提交事务，调用方才会拿到这份结果。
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
    })
  }
}
