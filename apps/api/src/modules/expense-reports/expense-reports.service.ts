import { Injectable, NotImplementedException } from '@nestjs/common'
import type { CreateExpenseReportDto } from '@/modules/expense-reports/dto/create-expense-report.dto.js'

@Injectable()
export class ExpenseReportsService {
  create(_applicantId: string, _dto: CreateExpenseReportDto): never {
    // S5b 接入事务后再返回创建结果，避免当前把未保存的草稿报告为成功。
    throw new NotImplementedException('暂不支持保存草稿')
  }
}
