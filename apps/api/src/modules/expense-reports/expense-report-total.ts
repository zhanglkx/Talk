export function sumExpenseReportCents(items: readonly { amountCents: number }[]): number {
  return items.reduce((total, item) => total + item.amountCents, 0)
}
