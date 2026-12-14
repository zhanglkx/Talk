import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ExpenseReportItemEntity } from '@/modules/expense-reports/expense-report-item.entity.js'
import { ExpenseReportEntity } from '@/modules/expense-reports/expense-report.entity.js'
import { ExpenseReportsController } from '@/modules/expense-reports/expense-reports.controller.js'
import { ExpenseReportsService } from '@/modules/expense-reports/expense-reports.service.js'
import { ExpenseTypesModule } from '@/modules/expense-types/expense-types.module.js'

@Module({
  imports: [
    TypeOrmModule.forFeature([ExpenseReportEntity, ExpenseReportItemEntity]),
    ExpenseTypesModule,
  ],
  controllers: [ExpenseReportsController],

  providers: [ExpenseReportsService],
})
export class ExpenseReportsModule {}
