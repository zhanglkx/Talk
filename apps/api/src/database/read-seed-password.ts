import { createInterface } from 'node:readline/promises'

export async function readSeedPassword(
  input: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
  output: NodeJS.WritableStream = process.stderr,
): Promise<string> {
  if (!input.isTTY) throw new Error('请在交互式终端中运行 seed:test')

  // 终端模式接管键盘输入，不给 readline 指定输出流，避免回显密码。
  const terminal = createInterface({ input, terminal: true, historySize: 0 })
  try {
    output.write('请输入演示员工的初始密码（输入不回显） ')
    for await (const password of terminal) {
      if (password.length === 0) throw new Error('演示密码不能为空')
      return password
    }
    throw new Error('已取消输入演示密码')
  } finally {
    terminal.close()
    output.write('\n')
  }
}
