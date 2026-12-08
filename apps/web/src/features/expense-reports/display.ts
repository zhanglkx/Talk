const reportTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function formatReportTime(timestamp: string) {
  return reportTimeFormatter.format(new Date(timestamp))
}

export function formatYuan(cents: number) {
  return (cents / 100).toFixed(2)
}
