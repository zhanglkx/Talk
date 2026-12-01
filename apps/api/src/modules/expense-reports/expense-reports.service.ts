import { randomUUIDv7 } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'
import type { CreateExpenseReportDto } from '@/modules/expense-reports/dto/create-expense-report.dto.js'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { sumExpenseReportCents } from '@/modules/expense-reports/expense-report-total.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'

@Injectable()
export class ExpenseReportsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  create(applicantId: string, dto: CreateExpenseReportDto) {
    const reportId = randomUUIDv7()
    const items = dto.items.map((item, index) => ({
      ...item,
      id: randomUUIDv7(),
      reportId,
      position: index + 1,
    }))

    // 两次写入和详情查询都使用事务提供的 manager，成功响应要等事务提交。
    return this.dataSource.transaction(async (manager) => {
      await manager.insert(ExpenseReportEntity, {
        id: reportId,
        applicantId,
        reason: dto.reason,
        status: 'draft',
        totalCents: sumExpenseReportCents(items),
      })
      await manager.insert(ExpenseReportItemEntity, items)

      const report = await manager
        .createQueryBuilder(ExpenseReportEntity, 'report')
        .innerJoinAndSelect('report.items', 'item')
        .innerJoinAndSelect('item.expenseType', 'expenseType')
        .where('report.id = :reportId', { reportId })
        .orderBy('item.position', 'ASC')
        .addOrderBy('item.id', 'ASC')
        .getOneOrFail()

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
