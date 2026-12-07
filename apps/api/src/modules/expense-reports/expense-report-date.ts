/**
 * 验证费用日期是否在有效范围内。
 * @param incurredOn 费用日期，格式为 YYYY-MM-DD。
 * @param now 当前日期，用于计算报销制度的时间范围。
 * @returns 如果日期在有效范围内，返回 true；否则返回 false。
 */
export function isValidExpenseDate(incurredOn: string, now: Date): boolean {
  let expenseDate: Temporal.PlainDate

  // DTO 已检查日期格式，这里还要拒绝 2 月 30 日这类不存在的日期。
  try {
    expenseDate = Temporal.PlainDate.from(incurredOn)
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }

  // 报销制度按北京时间换日，北京刚过零点时 UTC 仍可能是前一天。
  const today = Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO('Asia/Shanghai')
    .toPlainDate()
  // 从今天按日历往前数 90 天
  const earliestDate = today.subtract({ days: 90 })

  // 当天和刚好前 90 天都符合报销规则。
  return (
    //>= 0 表示「不早于最早日期」，`<= 0` 表示「不晚于今天」
    Temporal.PlainDate.compare(expenseDate, earliestDate) >= 0 &&
    Temporal.PlainDate.compare(expenseDate, today) <= 0
  )
}
