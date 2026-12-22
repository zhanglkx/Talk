import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource, type EntityMetadata } from 'typeorm'

// 只运行 TypeORM 的实体映射校验，不连接数据库。
export class OfflineDataSource extends DataSource {
  async buildMappings() {
    await this.buildMetadatas()
  }
}

export function uniqueKeys(entity: EntityMetadata) {
  const keys = [
    ...entity.uniques,
    ...entity.indices.filter((index) => index.isUnique && !index.where),
  ]
  return keys.map((key) => key.columns.map((column) => column.databaseName))
}

// 单独加载业务模块时提供真实的仓库依赖，跳过数据库连接。
export function offlineTypeOrmModule() {
  return TypeOrmModule.forRoot({
    type: 'postgres',
    database: 'expense_test',
    autoLoadEntities: true,
    manualInitialization: true,
  })
}
