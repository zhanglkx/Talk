import { randomBytes } from 'node:crypto'
import { hashPassword, verifyPassword } from '@/common/security/password-hash.js'

function randomPassword() {
  return randomBytes(24).toString('base64url')
}

describe('密码哈希与验证', () => {
  it('生成完整的 Argon2id 编码串，并能用原密码验证', async () => {
    const password = randomPassword()
    const hash = await hashPassword(password)

    // 断言只展示布尔结果，避免测试失败时打印密码或哈希。
    expect(hash.startsWith('$argon2id$')).toBe(true)
    expect(hash.includes(password)).toBe(false)
    expect(await verifyPassword(hash, password)).toBe(true)
  })

  it('同一密码每次生成不同的哈希，且两份都能验证成功', async () => {
    const password = randomPassword()
    const first = await hashPassword(password)
    const second = await hashPassword(password)

    expect(first === second).toBe(false)
    expect(await verifyPassword(first, password)).toBe(true)
    expect(await verifyPassword(second, password)).toBe(true)
  })

  it('密码错误时返回 false', async () => {
    const hash = await hashPassword(randomPassword())
    expect(await verifyPassword(hash, randomPassword())).toBe(false)
  })

  it('首尾空格也是密码的一部分', async () => {
    const password = ` ${randomPassword()} `
    const hash = await hashPassword(password)

    expect(await verifyPassword(hash, password)).toBe(true)
    expect(await verifyPassword(hash, password.trim())).toBe(false)
  })
})
