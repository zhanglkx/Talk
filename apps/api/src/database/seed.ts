import { QueryFailedError } from 'typeorm'
import { getSqlState } from '@/common/database/sql-state.js'
import dataSource from '@/database/data-source.js'
import { readSeedPassword } from '@/database/read-seed-password.js'
import { seedDemoData } from '@/database/seed-demo-data.js'

async function seed() {
  // 防止直接运行脚本时误写开发库。测试模式下，连接配置只允许访问本机的 expense_test。
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('演示数据只写入本机 expense_test，请使用 seed:test 命令')
  }

  // 输入取消时直接退出，避免先写入部门或占用数据库连接。
  const password = await readSeedPassword()
  await dataSource.initialize()
  try {
    const result = await seedDemoData(dataSource, password)
    console.log('演示数据初始化完成', result)
  } finally {
    // 即使查询或写入失败也要关闭连接池。让错误继续向外抛出，避免脚本误报成功。
    await dataSource.destroy()
  }
}

try {
  await seed()
} catch (error) {
  // TypeORM 的原始异常可能包含带密码哈希的 SQL 参数。
  if (error instanceof QueryFailedError) {
    const code = getSqlState(error)
    console.error(code ? `初始化失败，数据库错误码 ${code}` : '初始化失败，数据库写入异常')
  } else {
    console.error(error instanceof Error ? error.message : '初始化失败')
  }
  process.exitCode = 1
}
