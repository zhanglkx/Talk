import { BadRequestException, type StandardSchemaValidationPipeOptions } from '@nestjs/common'
import { isFieldError, type FieldError } from '@/common/field-error.js'

type ExceptionFactory = NonNullable<StandardSchemaValidationPipeOptions['exceptionFactory']>
type ValidationIssue = Parameters<ExceptionFactory>[0][number]

// 标准 schema 的路径段可能是 { key } 对象，统一取出 key
function toPath(issue: ValidationIssue): unknown[] {
  return (issue.path ?? []).map((segment) =>
    typeof segment === 'object' && segment !== null ? segment.key : segment,
  )
}

// Zod 把未知字段报在父对象上，路径指向的不是输入框，按整体错误处理
function isUnknownKeyIssue(issue: ValidationIssue): boolean {
  return 'code' in issue && issue.code === 'unrecognized_keys'
}

// 把校验问题转成统一错误契约：能定位到字段的进 fieldErrors，其余拼进外层 message。
// 路径校验复用 isFieldError，和过滤器、Web 端按同一套规则判断
export function toValidationException(issues: readonly ValidationIssue[]): BadRequestException {
  const fieldErrors: FieldError[] = []
  const bodyMessages: string[] = []

  for (const issue of issues) {
    const candidate = { path: toPath(issue), message: issue.message }
    if (!isUnknownKeyIssue(issue) && isFieldError(candidate)) {
      fieldErrors.push(candidate)
    } else {
      bodyMessages.push(issue.message)
    }
  }

  return new BadRequestException({
    message:
      bodyMessages.length === 0 ? '请求参数不合法' : `请求参数不合法：${bodyMessages.join('；')}`,
    // 空数组由过滤器省略，响应里不出现 fieldErrors
    fieldErrors,
  })
}
