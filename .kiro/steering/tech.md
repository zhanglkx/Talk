# 技术约束

## 运行与验证

安装与启动见[本地运行说明](../../README.md#本地运行)。脚本和版本以[根目录](../../package.json)、[API](../../apps/api/package.json)、[Web](../../apps/web/package.json) 的 `package.json` 和仓库唯一的 `pnpm-lock.yaml` 为准。

| 目的 | 在仓库根目录运行 | 验证范围 |
|---|---|---|
| 本地开发 | `pnpm dev` | Web 和 API 并行启动。可用 `pnpm --filter @xinghe/api dev` 或 `pnpm --filter @xinghe/web dev` 单独启动 |
| 静态检查 | `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 两端类型、oxlint 和 Prettier。构建不覆盖全部测试文件的类型检查 |
| 单元与契约测试 | `pnpm test` | API 单元测试和 Web 测试，不验证真实数据库 |
| API 接口测试 | `pnpm --filter @xinghe/api run test:e2e` | 请求校验、路由及响应等 HTTP 行为 |
| 数据库集成测试 | `pnpm --filter @xinghe/api run test:integration` | 在专用库执行迁移后运行集成测试 |
| 构建 | `pnpm build` | 两端构建产物 |

- 数据库测试只允许本机 `expense_test`。显式提供 `TEST_DATABASE_URL`，测试进程使用 `NODE_ENV=test`，不加载开发环境文件。连接限制见[测试库校验](../../apps/api/src/config/test-database.ts)。缺少条件时记录未验证项，不回退到开发库。
- 通过 API 的 `migration:*` 脚本管理迁移。检查测试库迁移时同样要指定测试环境，例如 `NODE_ENV=test pnpm --filter @xinghe/api run migration:show`。开发库使用 `DATABASE_URL`，应用启动和迁移共用[环境校验](../../apps/api/src/config/environment.ts)。
- 使用项目自带的 Nest CLI。Volta 固定 Node，两端继承根配置。pnpm 由 `packageManager` 选择，不执行 `volta pin pnpm`。检查实际运行的 Node 版本，必要时用 `volta run --node <项目版本> pnpm …`。
- 使用项目的 npm 官方源，依赖锁精确版本，保留 pnpm 一天发布冷却期。仅在紧急修复等确有需要时显式加例外，并在提交中说明。Node 只升级到 LTS，同步调整 `engines` 和 `volta`。升级 TypeScript 前检查 Nest CLI 和 openapi-typescript 的兼容性。
- [提交钩子](../../.husky/)运行 lint-staged 和 commitlint。前者按[暂存文件类型](../../lint-staged.config.mjs)格式化并触发对应应用的 lint。部署时若未安装开发依赖，注意跳过依赖 Husky 的 prepare 脚本。使用原有 git-ai 代理时，推送也会同步 `refs/notes/ai`。

## 架构与业务约束

- 单个 NestJS API、React Web 和 PostgreSQL。按[迭代路线](../../docs/plan/README.md#四13-周路线)引入中间件，W09 可增加共用代码的 worker。提前引入需说明原因并经作者同意。不拆微服务，不引入 GraphQL、Kafka/RabbitMQ、第二套 ORM 或 SSR。
- 表结构只用 migration 修改。保持 `synchronize: false`，应用启动不自动执行迁移。已提交并推送的迁移保持不变，修正另建迁移。
- 金额以整数分计算和存储。时间点用 `timestamptz`，费用发生日等纯日期用 `date`。按日、月统计以 `Asia/Shanghai` 划分边界。
- 身份由服务端确定。接入登录后从校验过的凭证获取身份。权限由后端检查，前端只控制显示。用户 ID、角色、总金额不能由客户端决定。
- 接口前缀为 `/api/v1`。按 [ADR 0002](../../docs/adr/0002-接口只使用GET和POST.md) 用 GET 只读、POST 写入，其他方法返回 405，HEAD 和 OPTIONS 放行。开发由 Vite 代理到仅监听 `127.0.0.1` 的 API，上线由 Nginx 代理，不开 CORS。容器化时核对监听地址。
- 配置在启动时校验。保留 `.env.example`，不提交 `.env`。日志不记录密码、令牌、Cookie、发票内容或完整请求体。
