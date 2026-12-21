import { parseArgs } from 'node:util'
import { trimmedText } from '@/common/validation/text.js'

// UID（User Identifier，用户标识）在这里指员工登录账号，和登录时使用相同的校验规则。
const adminUidSchema = trimmedText(1, 100, '首位管理员登录账号（--uid）')

export function readAdminUid(args: readonly string[] = process.argv.slice(2)): string {
  const { values } = parseArgs({
    args,
    // 收集所有传入的账号，避免重复指定时只保留最后一个。
    options: { uid: { type: 'string', multiple: true } },
  })
  if (values.uid && values.uid.length > 1) throw new Error('--uid 只能指定一次')

  const result = adminUidSchema.safeParse(values.uid?.[0])
  if (!result.success) throw new Error(result.error.issues[0].message)
  return result.data
}
