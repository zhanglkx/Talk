// 与后端保持一致，按 Unicode 码点计数。空格保留，但不充当特殊字符。
export function passwordChecks(value: string) {
  const length = Array.from(value).length
  return [
    { label: '8～32 位', met: length >= 8 && length <= 32 },
    { label: '大写字母', met: /[A-Z]/.test(value) },
    { label: '小写字母', met: /[a-z]/.test(value) },
    { label: '数字', met: /[0-9]/.test(value) },
    // Unicode 的 P（Punctuation，标点）和 S（Symbol，符号）均可。
    { label: '特殊字符（标点或符号）', met: /[\p{P}\p{S}]/u.test(value) },
  ]
}

export function newPasswordError(password: string, original: string) {
  if (!password) return '请输入新密码'
  if (password === original) return '新旧密码不能相同'
  if (passwordChecks(password).some((check) => !check.met)) return '请满足下方所有密码要求'
}
