import { z } from 'zod'

export function jsonBodyContract(schema: object, componentSchemas?: object) {
  // 将 OpenAPI 组件引用转为 JSON Schema 本地引用，内联定义和 DTO 引用都能验证。
  const json = JSON.stringify(
    { ...schema, definitions: componentSchemas },
    (key, value: unknown) =>
      key === '$ref' && typeof value === 'string'
        ? value.replace(/^#\/components\/schemas\//, '#/definitions/')
        : value,
  )
  return z.fromJSONSchema(JSON.parse(json), { defaultTarget: 'openapi-3.0' })
}
