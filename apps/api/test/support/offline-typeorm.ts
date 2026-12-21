import { TypeOrmModule } from '@nestjs/typeorm'

// 单独加载业务模块时提供真实的仓库依赖，跳过数据库连接。
export function offlineTypeOrmModule() {
  return TypeOrmModule.forRoot({
    type: 'postgres',
    database: 'expense_test',
    autoLoadEntities: true,
    manualInitialization: true,
  })
}
