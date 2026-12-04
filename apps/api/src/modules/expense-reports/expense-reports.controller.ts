import { Body, Controller, Post, Get, UseGuards, ParseUUIDPipe, Param } from '@nestjs/common'
import { ApplicantGuard, ApplicantId } from '@/modules/expense-reports/applicant-identity.js'
import {
  createExpenseReportSchema,
  type CreateExpenseReportDto,
} from '@/modules/expense-reports/dto/create-expense-report.dto.js'
import { ExpenseReportsService } from '@/modules/expense-reports/expense-reports.service.js'

@Controller('expense-reports')
@UseGuards(ApplicantGuard)
export class ExpenseReportsController {
  constructor(private readonly expenseReportsService: ExpenseReportsService) {}

  @Post()
  create(
    @ApplicantId() applicantId: string,
    @Body({ schema: createExpenseReportSchema }) dto: CreateExpenseReportDto,
  ) {
    return this.expenseReportsService.create(applicantId, dto)
  }

  @Get(':id')
  findOne(@ApplicantId() applicantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenseReportsService.findOne(applicantId, id)
  }
}
