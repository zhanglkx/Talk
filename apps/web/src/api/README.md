# 前端请求模块

调用方向：页面 / 业务 Hook → `@/api/index.ts` → 业务 API → `http/client.ts` → Axios。

- `http/client.ts` 统一管理 `/api/v1` 前缀、10 秒默认超时和 AbortSignal。成功 JSON 采用 `{ data, requestId }` 格式，客户端检查这两项后只返回 `data`。204 空响应返回 `undefined`。
- `auth/` 的登录、续期、退出请求都不带 Bearer 凭证，不参与自动续期。账号去掉首尾空白，密码按原样发送。续期、退出无需请求体，由浏览器携带 HttpOnly Cookie。请求和返回类型来自 OpenAPI。登录和续期的 `data` 仅含非空访问凭证 `accessToken` 和布尔值 `hasChangedInitialPassword`，其中 `false` 表示仍需修改初始密码。退出检查 `null`。
- `authApi.changePassword` 使用当前访问凭证，请求体只发未经裁剪的 `oldPassword` 和 `newPassword`。确认密码仅在表单中比较。成功响应要求 `hasChangedInitialPassword` 为 `true`，登录模块确认仍为同一员工且会话已更换后才进入报销列表。
- [登录状态](../auth/session.ts)只在内存中保存访问凭证和首次改密状态。启动时先尝试续期，再决定是否显示原地址的页面。仅在首次恢复返回 401 时安静显示登录页，临时故障保留原地址供重试。主动退出会取消当前业务请求、卸载缓存，等待进行中的续期结束后再请求退出。退出确认前禁用新登录。
- `http/errors.ts`：将错误转为 `ApiError`，保留 `kind`、HTTP `status`、服务端提供的整数错误码 `code`、`requestId` 和可选的 `fieldErrors`（每项 `path` + `message`，结构不合格时整组忽略，5xx 不保留）。兼容当前 Nest 错误和校验提示数组；5xx 使用统一提示。错误对象不保存原始请求体和认证配置。
- `health/`、`expense-types/`、`expense-reports/` 各自维护方法和业务类型别名，通过公共 HTTP 客户端收发请求。输入、查询参数及返回数据的类型来自生成文件。
- `index.ts`：页面与业务 Hook 的公共入口，显式导出业务 API、类型和公共错误，不导出 HTTP 实例。

## 续期与重试

- 登录、续期、首次改密和退出都会写同一份 Cookie。[浏览器锁](../auth/cookie.ts)让同源标签页依次处理这些响应，缺少 Web Locks 时仅保证当前页内的顺序。`localStorage` 只共享随机生成的登录版本号，普通续期沿用原版本。换人、改密和退出更新版本，让其他标签页结束旧登录。`sessionStorage` 记录尚未确认退出的版本，重试退出时跳过其他页的新登录。
- 首次改密在等待浏览器锁之前处理到期或进行中的续期。发送时使用内部选项 `manualRenewal` 避免重复排队。改密返回 401 时只尝试恢复登录，恢复成功后由员工重新提交。结果不确定时提示刷新确认，禁止自动重发。
- 待改密时只挂载改密页。受保护请求收到 403 和业务码 40301 时保留登录并切回改密页，停止业务回读。40302 由当前业务页面提示无权操作。两个响应都不触发续期。
- 业务请求发出前检查访问凭证到期时间。闲置时不定时续期，下一次操作再续期。服务端仍负责验签。同页同一次登录只保留一份进行中的续期，取消某个查询不影响其他等待者。续期成功沿用原登录和表单，迟到的旧 401 复用已换好的凭证。
- 受保护的 GET 收到 401 可先续期再重发一次。写接口需由业务模块显式开启 `retryOnGuardRejection`，且 HTTP 状态和业务码都为 401、提示为「请重新登录」、响应头和响应体的请求编号一致。这个约定依赖[当前守卫](../../../api/src/modules/auth/auth.guard.ts)在业务执行前拒绝请求，[接口测试](../../../api/test/auth-guard.e2e-spec.ts)固定了草稿新增的行为。守卫响应变动时同步检查这里的判断。
- 单次操作最多等待一次续期。续期返回 401 时结束本次登录。临时故障以 `kind: 'refresh'` 通知调用方，保留表单，不触发查询自动重试或写入后的立即回读。403 保留登录。写入超时、断网或响应异常时不自动重发，保存草稿时先核对列表。
- 退出或换人时中止关联请求。续期返回后再检查发起时的登录、员工和会话 ID，防止旧请求以新身份继续。取消请求无法撤销服务端已完成的写入。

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
