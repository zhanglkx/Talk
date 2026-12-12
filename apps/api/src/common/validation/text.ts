import { z } from 'zod'

// 按 Unicode 码点计数，和 PostgreSQL varchar(n) 的字符数一致。
// string.length 数的是 UTF-16 码元，一个 emoji 会算成 2
export function codePointLength(value: string): number {
  // 有意按码点而不是字素簇计数，与数据库的长度限制保持一致
  // oxlint-disable-next-line no-misused-spread
  return [...value].length
}

// JSON 能表达空字符和孤立的 UTF-16 代理项。前者会让 PostgreSQL 拒绝写入或查询，
// 后者转成 UTF-8 时会被替换成 U+FFFD。在请求入口拒绝两者，避免报 500 或悄悄改变原文。
export function databaseText(label: string) {
  return z
    .string({
      error: (issue) => (issue.input === undefined ? `请填写${label}` : `${label}需为文本`),
    })
    .refine((value) => !value.includes('\u0000') && value.isWellFormed(), {
      error: `${label}包含不支持的字符`,
      abort: true,
    })
}

// 去首尾空白后，长度落在 [min, max] 闭区间内的文本
export function trimmedText(min: number, max: number, label: string) {
  return databaseText(label)
    .trim()
    .refine(
      (value) => {
        const length = codePointLength(value)
        return length >= min && length <= max
      },
      { error: min > 0 ? `${label}需为 ${min}～${max} 字` : `${label}最多 ${max} 字` },
    )
}
