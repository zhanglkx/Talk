import { getSqlState } from '@/common/database/sql-state.js'
import { initAdmin } from '@/database/init-admin.js'
import { readAdminUid } from '@/database/read-admin-uid.js'

// CLI（Command Line Interface，命令行入口）只输出当前步骤的排查提示，避免回显账号或连接信息。
let failureHint = '请用 --uid 指定一个有效的员工登录账号'

async function main() {
  const uid = readAdminUid()

  // 数据源模块在加载时就会校验连接配置，等参数通过后再加载。
  failureHint = '请检查数据库配置和连接'
  const { default: dataSource } = await import('@/database/data-source.js')
  await dataSource.initialize()
  try {
    failureHint = '请确认员工账号存在且未停用，管理员角色和角色分配权限有效'
    const granted = await dataSource.transaction((manager) => initAdmin(manager, uid))
    // 等数据库确认提交后再报告结果，已有管理员时也正常退出。
    console.log(granted ? '首位管理员初始化成功' : '已有可用管理员，跳过授权')
  } finally {
    // 关闭连接失败也要保留原来的事务结果，避免把已提交的授权误报成回滚。
    await dataSource.destroy().catch(() => {
      console.error('关闭数据库连接失败')
      process.exitCode = 1
    })
  }
}

try {
  await main()
} catch (error) {
  const code = getSqlState(error)
  const reason = code ? `数据库错误码 ${code}` : failureHint
  console.error(`首位管理员初始化失败，${reason}`)
  process.exitCode = 1
}
