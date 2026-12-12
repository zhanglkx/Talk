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
import { ExpenseReportDocs } from '@/modules/expense-reports/expense-reports.openapi.js'
import {
  type UpdateExpenseReportDto,
  updateExpenseReportSchema,
} from '@/modules/expense-reports/dto/update-expense-report.dto.js'
import {
  getExpenseReportSchema,
  type GetExpenseReportDto,
} from '@/modules/expense-reports/dto/get-expense-report.dto.js'

@Controller('expense-reports')
// 守卫覆盖所有草稿路由。每个接口再把守卫确定的身份交给 Service，限定能读写的单据范围。
@UseGuards(ApplicantGuard)
@ExpenseReportDocs.common()
export class ExpenseReportsController {
  constructor(private readonly expenseReportsService: ExpenseReportsService) {}

  @Post()
  @ExpenseReportDocs.create()
  create(
    @ApplicantId() applicantId: string,
    @Body({ schema: createExpenseReportSchema }) dto: CreateExpenseReportDto,
  ) {
    return this.expenseReportsService.create(applicantId, dto)
  }

  @Get(':id')
  @ExpenseReportDocs.findOne()
  findOne(@ApplicantId() applicantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenseReportsService.findOne(applicantId, id)
  }

  @Post(':id/update')
  // Nest 的 POST 默认返回 201。这里更新已有草稿，按接口约定返回 200。
  @HttpCode(HttpStatus.OK)
  @ExpenseReportDocs.update()
  update(
    @ApplicantId() applicantId: string,
    @Body({ schema: updateExpenseReportSchema }) dto: UpdateExpenseReportDto,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.expenseReportsService.update(applicantId, id, dto)
  }

  @Get()
  @ExpenseReportDocs.findAll()
  findAll(
    @ApplicantId() applicantId: string,
    @Query({ schema: getExpenseReportSchema }) dto: GetExpenseReportDto,
  ) {
    return this.expenseReportsService.findAll(applicantId, dto)
  }
}
