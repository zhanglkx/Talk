# 目录与代码约定

开发分工和模块边界见[项目约定](../../AGENTS.md)。这里按职责列入口，功能进度以[当周迭代](../../docs/plan/README.md)为准。

## API

- [应用装配](../../apps/api/src/app.module.ts)负责配置、数据库连接和模块注册。[HTTP 配置](../../apps/api/src/configure-app.ts)统一路由前缀、请求 ID、方法检查、校验和响应处理。应用与接口测试共用这个入口。
- `apps/api/src/modules/` 按业务组织。报销类型、草稿和组织数据分别在 `expense-types/`、`expense-reports/`、`organization/`。仅供本模块使用的 DTO、实体和规则随模块存放。草稿链路见[代码导读](../../docs/代码导读.md)。
- `apps/api/src/common/` 放复用的校验、错误处理、中间件和密码哈希等。UUID 路径参数经 `ParseUUIDPipe` 校验，格式不合法返回 400。
- `apps/api/src/config/` 校验环境和测试库地址。`apps/api/src/database/` 放命令行数据源、迁移和演示数据脚本。数据库结构、应用实体注册和实际读写需要分别验证。

## Web

- `apps/web/src/pages/` 组合页面，`apps/web/src/features/` 按业务放组件、表单逻辑、TanStack Query 查询键和 Hook。查询键按业务集中定义，读写共用。写入成功或失败后都让相关查询失效，重试策略见 [query-client.ts](../../apps/web/src/query-client.ts)。
- [业务 API](../../apps/web/src/api/README.md)各自维护路径和类型，显式导出方法和类型。模块内部直接引用所需文件，避免从公共入口循环导入。接口变更后重新生成 `apps/web/src/generated/openapi.ts`，不手改生成文件。
- 业务代码不直接调用 Axios、`fetch` 或 `XMLHttpRequest`。新增传输方式时单独封装。公共 HTTP 层处理请求和错误归一化，提示、表单反馈和导航留给调用方。提示用 `App.useApp()` 的实例。请求边界由 [oxlint](../../apps/web/.oxlintrc.json) 检查。

## 导入、测试与提交

- 应用和测试引用本应用的 `src/` 时用 `@/`。Nest CLI 生成业务文件后，将相对导入改为该别名。API 用 NodeNext 和 `.js` 后缀，Web 写实际扩展名。Web 别名在 `tsconfig.app.json` 和 `vite.config.ts` 保持一致。公开资源按网址引用。
- 单测目录见[项目约定](../../AGENTS.md#代码边界)。API 接口测试放在 `apps/api/test/*.e2e-spec.ts`，连库测试放在 `apps/api/test/*.integration-spec.ts`。
- 中文注释说明原因。格式以 [Prettier 配置](../../.prettierrc.json)为准，[忽略清单](../../.prettierignore)中的 Markdown 手工排版。
- 个人项目在 `main` 上按小步提交和推送，不开功能分支或 PR。每次提交只做一件事，纯格式改动单独提交。遵守[中文提交约定](../../.cursor/rules/commit-chinese.mdc)，写清改动原因，摘要避免以英文大写字母开头。
