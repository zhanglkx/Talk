import { Module } from '@nestjs/common'
import { ExpenseTypesController } from '@/modules/expense-types/expense-types.controller.js'
import { ExpenseTypesService } from '@/modules/expense-types/expense-types.service.js'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ExpenseTypeEntity } from '@/modules/expense-types/expense-type.entity.js'
import { RbacModule } from '@/modules/rbac/rbac.module.js'

@Module({
  imports: [TypeOrmModule.forFeature([ExpenseTypeEntity]), RbacModule],
  controllers: [ExpenseTypesController],
  providers: [ExpenseTypesService],
  // 草稿模块只需通过 Service 检查可用类型。Repository 留在本模块，避免两处各写一套查询规则。
  exports: [ExpenseTypesService],
})
export class ExpenseTypesModule {}
