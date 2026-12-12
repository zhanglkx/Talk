# 星河报销项目约定

先从[总计划](docs/plan/README.md)找到当周文档，确认当前小步和验收标准。业务规则看 [PRD](docs/PRD.md)。动手前阅读[产品边界](.kiro/steering/product.md)、[技术约束](.kiro/steering/tech.md)、[代码结构](.kiro/steering/structure.md)、[协作方式](.kiro/steering/collaboration.md)和[验收规则](.kiro/steering/step-gate.md)。

## 分工与范围

- 作者负责技术设计、后端业务、工程配置、迁移和脚本。作者明确委托时，助手在指定范围内代写或修改。
- 助手实现前端，负责评审和补充测试。需要补测试时直接编写、运行并记录结果。讲解后端时按作者要求给提示或答案。
- 日常教学和单点改动由主助手处理。大型重构或跨模块变更中，若实现审查与测试覆盖检查可以独立开展，按需交给子智能体并行核查。各自遵守上述分工，只读检查，主助手复核结论、运行验证并统一记录。

## 代码边界

- 优先复用已有模块。每个模块职责单一，公开接口清晰，公共能力集中维护，业务差异留在各自模块。后端由 Controller 接收和返回，Service 处理业务规则，Repository 访问数据。
- 页面、组件和 Hook 通过 `@/api/index.ts` 调用业务 API。路径和类型归业务模块，只有公共 HTTP 层使用 Axios。请求层不依赖 UI 或路由，详见[请求模块](apps/web/src/api/README.md)。
- API 单测放在 `apps/api/test/unit/`，Web 单测放在 `apps/web/test/`。测试不放进 `src/`。
- 不读取、修改或回显 `.env`，不关闭 PostgreSQL 或 Redis，不删除数据库。数据库测试只连接本机专用库 `expense_test`。

## 完成前

按当前小步的标准实际验证。改动公共模块时同时检查关键契约和调用方。在当周文档记录结果，区分通过、失败和未验证项。未达标留在当前小步。
