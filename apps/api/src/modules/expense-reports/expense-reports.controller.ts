import {
  Body,
  Controller,
  Post,
  Get,
  UseGuards,
  ParseUUIDPipe,
  Param,
  HttpStatus,
  HttpCode,
  Query,
} from '@nestjs/common'
import { ApplicantGuard, ApplicantId } from '@/modules/expense-reports/applicant-identity.js'
import {
  createExpenseReportSchema,
  type CreateExpenseReportDto,
} from '@/modules/expense-reports/dto/create-expense-report.dto.js'
import { ExpenseReportsService } from '@/modules/expense-reports/expense-reports.service.js'
import {
  type UpdateExpenseReportDto,
  updateExpenseReportSchema,
} from '@/modules/expense-reports/dto/update-expense-report.dto.js'
import {
  getExpenseReportSchema,
  type GetExpenseReportDto,
} from '@/modules/expense-reports/dto/get-expense-report.dto.js'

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

  @Post(':id/update')
  @HttpCode(HttpStatus.OK)
  update(
    @ApplicantId() applicantId: string,
    // 前端发来的 JSON
    @Body({ schema: updateExpenseReportSchema }) dto: UpdateExpenseReportDto,
    // 请求 URL 里取出 :id
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.expenseReportsService.update(applicantId, id, dto)
  }

  @Get()
  findAll(
    @ApplicantId() applicantId: string,
    @Query({ schema: getExpenseReportSchema }) dto: GetExpenseReportDto,
  ) {
    return this.expenseReportsService.findAll(applicantId, dto)
  }
}
