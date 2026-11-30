import { z } from 'zod'

// 请求体的外层对象：未知字段直接拒绝，请求体不是对象时给中文提示。
// 这两类错误的路径是 []，定位不到具体输入框，校验管道会把它们放进外层 message
export function requestBody<Shape extends z.ZodRawShape>(shape: Shape) {
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? `不支持的字段：${issue.keys.join('、')}`
        : '请求体需为 JSON 对象',
  })
}
