import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common'
import { ApiSuccessResponse } from '@/common/openapi/http-responses.js'
import {
  createExpenseTypeSchema,
  type CreateExpenseTypeDto,
} from '@/modules/expense-types/dto/create-expense-type.dto.js'
import {
  updateExpenseTypeSchema,
  type UpdateExpenseTypeDto,
} from '@/modules/expense-types/dto/update-expense-type.dto.js'
import { ExpenseTypeModel } from '@/modules/expense-types/expense-type.model.js'
import { ExpenseTypeDocs } from '@/modules/expense-types/expense-types.openapi.js'
import { ExpenseTypesService } from '@/modules/expense-types/expense-types.service.js'

// 只负责接收请求、调用 service、返回结果；业务规则都在 ExpenseTypesService 里。
// 路径里的 id 都经过 ParseUUIDPipe：不是合法的 UUID 时直接返回 400。
// 不检查的话，这个值会原样传给 PostgreSQL，uuid 列解析失败，接口返回 500。
// 请求体通过 @Body({ schema }) 交给全局校验管道（见 configureApp），service 收到的是去过空白的值
@Controller('expense-types')
export class ExpenseTypesController {
  constructor(private readonly expenseTypesService: ExpenseTypesService) {}

  @Get()
  @ApiSuccessResponse(HttpStatus.OK, [ExpenseTypeModel], '报销类型列表，包含已停用的类型')
  async findAll() {
    return this.expenseTypesService.findAll()
  }

  // 新建了一条记录，用 POST 默认的 201 Created
  @Post()
  @ExpenseTypeDocs.create()
  async create(
    @Body({ schema: createExpenseTypeSchema }) createExpenseTypeDto: CreateExpenseTypeDto,
  ) {
    return this.expenseTypesService.create(createExpenseTypeDto)
  }

  @Post(':id/update')
  @HttpCode(HttpStatus.OK)
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: updateExpenseTypeSchema }) updateExpenseTypeDto: UpdateExpenseTypeDto,
  ) {
    return this.expenseTypesService.update(id, updateExpenseTypeDto)
  }

  // 停用、启用改的是已有的记录，没有新建，所以返回 200，而不是 POST 默认的 201
  @Post(':id/disable')
  @HttpCode(HttpStatus.OK)
  async disable(@Param('id', ParseUUIDPipe) id: string) {
    return this.expenseTypesService.disable(id)
  }

  @Post(':id/enable')
  @HttpCode(HttpStatus.OK)
  async enable(@Param('id', ParseUUIDPipe) id: string) {
    return this.expenseTypesService.enable(id)
  }
}
