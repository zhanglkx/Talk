import { randomBytes } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { readSeedPassword } from '@/database/read-seed-password.js'

function startPrompt() {
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: false,
    setRawMode: vi.fn(),
  })
  const output = new PassThrough().setEncoding('utf8')
  const result = readSeedPassword(input, output)
  return { input, output, result }
}

describe('演示密码输入', () => {
  it('输入不回显，支持退格并保留首尾空格', async () => {
    const { input, output, result } = startPrompt()
    const password = ` ${randomBytes(24).toString('base64url')} `
    input.write(`${password}x\x7f\r`)

    // 比较布尔值，避免断言失败时输出密码。
    expect((await result) === password).toBe(true)
    const prompt = String(output.read())
    expect(prompt.includes(password.trim())).toBe(false)
    expect(input.setRawMode).toHaveBeenCalledWith(true)
    expect(input.setRawMode).toHaveBeenLastCalledWith(false)
  })

  it.each([
    ['直接回车', '\r', /不能为空/],
    ['Ctrl+C', '\x03', /已取消/],
    ['Ctrl+D', '\x04', /已取消/],
  ] as const)('%s 时中止初始化并恢复终端', async (_, key, error) => {
    const { input, result } = startPrompt()
    input.write(key)
    await expect(result).rejects.toThrow(error)
    expect(input.setRawMode).toHaveBeenLastCalledWith(false)
  })

  it('未连接交互终端时立即退出', async () => {
    await expect(readSeedPassword(new PassThrough())).rejects.toThrow(/交互式终端/)
  })
})
