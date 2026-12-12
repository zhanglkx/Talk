// 入参已通过整数分校验。20 条明细合计最多 1 亿分，累加不会超过 JS 安全整数或数据库 integer 的范围。
export function sumExpenseReportCents(items: readonly { amountCents: number }[]): number {
  return items.reduce((total, item) => total + item.amountCents, 0)
}
