# 前端请求模块

调用方向：页面 / 业务 Hook → `@/api/index.ts` → 业务 API → `http/client.ts` → Axios。

- `http/client.ts` 统一管理 `/api/v1` 前缀、10 秒默认超时和 AbortSignal。成功 JSON 采用 `{ data, requestId }` 格式，客户端检查这两项后只返回 `data`。204 空响应返回 `undefined`。每次调用发送一次请求，重试由调用层按业务语义决定。
- `auth/` 的 `authApi.login` 通过匿名请求提交账号和密码。账号去掉首尾空白，密码按原样发送。请求和返回类型来自 OpenAPI，模块检查解包后的访问凭证字符串。登录失败的 401 由登录页处理。
- 登录成功后，访问凭证只保存在 [Zustand 内存状态](../auth/session.ts)。公共 HTTP 客户端在每次受保护请求发出前读取当前凭证，设置 Bearer 请求头。浏览器单独保存 HttpOnly 刷新凭证 Cookie。页面续期尚未接入，刷新页面后仍需重新登录。
- 受保护请求返回 401 时，只结束发起该请求的那次登录。页面空闲时按 JWT 的 `exp` 提醒重新登录，服务端仍负责验签。主动退出和过期都会取消这次登录的在途请求，路由回到登录页。每次登录使用独立的查询缓存，离开业务布局时清空。取消请求不能撤销服务端已经完成的写入。
- `http/errors.ts`：将错误转为 `ApiError`，保留 `kind`、HTTP `status`、服务端提供的整数错误码 `code`、`requestId` 和可选的 `fieldErrors`（每项 `path` + `message`，结构不合格时整组忽略，5xx 不保留）。兼容当前 Nest 错误和校验提示数组；5xx 使用统一提示。错误对象不保存原始请求体和认证配置。
- `health/`、`expense-types/`、`expense-reports/` 各自维护方法和业务类型别名，通过公共 HTTP 客户端收发请求。输入、查询参数及返回数据的类型来自生成文件。
- `index.ts`：页面与业务 Hook 的公共入口，显式导出业务 API、类型和公共错误，不导出 HTTP 实例。

## 调用

```ts
import { expenseReportsApi, expenseTypesApi } from '@/api/index.ts'

const rows = await expenseTypesApi.list()
const created = await expenseTypesApi.create({ name: '差旅', description: '虚构出差费用' })
const drafts = await expenseReportsApi.list({ page: 1, keyword: '差旅' })
```

接入 TanStack Query 时，将它提供的 `signal` 透传给 `expenseTypesApi.list({ signal })`，组件卸载或查询取消时即可终止请求。

请求选项支持 `signal`、`timeout`、`params`、`headers`；这些选项不能覆盖统一地址、HTTP 方法和响应解析方式。JSON 请求头由 Axios 按请求体设置，传入 FormData 时自动生成 multipart boundary。

## 错误处理

从公共入口导入 `ApiError` 和 `isRequestCanceled`。捕获后通过 `error instanceof ApiError` 收窄类型：

- `kind === 'http'`：按 `status` 判断；有 `fieldErrors` 时把每项的 `path` 作为 `name` 交给 `form.setFields` 显示在对应字段，其他错误根据页面需要展示。
- `kind === 'timeout'` 或 `network`：展示提示，并提供用户主动重试。
- `isRequestCanceled(error)`：属于主动取消，结束对应操作即可。
- `kind === 'invalid-response'` 表示成功响应无法解析为 JSON，或响应体缺少 `data`、有效的 `requestId`。

请求层只返回数据或抛出错误。表单反馈、通知、登录跳转等行为由 UI 或认证业务模块处理。

## 更新接口类型

后端修改接口契约后，启动本地 API，等到 [OpenAPI 文档](http://127.0.0.1:3000/api/v1/openapi.json) 可访问，再从仓库根目录运行：

```sh
pnpm --filter @xinghe/web run api:generate
pnpm --filter @xinghe/web run typecheck
```

生成命令读取本地文档、写入并格式化 `apps/web/src/generated/openapi.ts`。将生成结果随接口改动一起提交。业务模块从 `operations` 取请求体和查询参数，从 `components` 取成功响应中 `data` 的模型，再从 `src/api/index.ts` 显式导出业务方法和类型。

`pnpm --filter @xinghe/web test` 运行本机虚构 HTTP 服务上的契约测试，不依赖真实 API、数据库或 `.env`；`pnpm typecheck` 同时检查测试类型。`pnpm lint` 检查直接使用请求库和页面越过业务 API 的行为。
