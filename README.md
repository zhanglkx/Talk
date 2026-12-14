# 星河报销｜企业费用报销系统（全栈学习项目）

用虚构数据练习企业级全栈开发：员工提交报销单 → 部门主管审批 → 财务审核打款。前端 React + Ant Design，后端 NestJS + PostgreSQL，按业务需要逐步引入 Redis、Nginx、Docker 和 AI。

不是真实的财务系统。代码、测试、文档和日志里只出现虚构的公司、员工和金额。

## 当前状态

已完成报销类型管理、草稿列表、详情、新建与编辑。W03 正在接入登录与鉴权，开发和测试环境暂用固定的虚构申请人。当前版本只用于本地学习。

上一版个人账本已归档为 tag `v1-backend-first`。本项目从 2026-10-27 重新开始，进度见学习计划。

## 文档

- [产品需求](docs/PRD.md)：角色、报销单流程、业务规则和范围
- [13 周学习计划](docs/plan/README.md)：方法、技术栈与引入时机、周路线、企业级清单、进度
- [本周迭代 W03 登录与鉴权](docs/plan/W03-登录与鉴权.md)
- [从「保存草稿」读懂后端](docs/代码导读.md)
- [模板与 Review 清单](docs/plan/templates.md)
- [架构决策记录](docs/adr/README.md)

## 本地运行

需要 Node.js 26.13.0、pnpm 12.15.0 和运行中的本地 PostgreSQL 18。

1. 克隆仓库并安装依赖。把 `YOUR_REPOSITORY_URL` 换成项目的 Git 仓库地址。

   ```sh
   git clone YOUR_REPOSITORY_URL xinghe-expense
   cd xinghe-expense
   pnpm install --frozen-lockfile
   ```

2. 首次运行时创建开发库并复制 API 配置模板。

   ```sh
   createdb -h 127.0.0.1 expense_dev
   test -e apps/api/.env || cp apps/api/.env.example apps/api/.env
   ```

   模板默认连接本机的 `expense_dev`。按本机数据库的端口和认证方式配置 `apps/api/.env` 中的 `DATABASE_URL`。

   启动 API 前，为 `JWT_SECRET` 填入由至少 32 字节随机数据生成的本地密钥，勿提交或分享。已有配置也需补齐这项和 `JWT_EXPIRES_IN`。有效期以秒为单位，模板中的 `900` 表示 15 分钟。单独执行数据库迁移或种子脚本无需这两项。

3. 执行数据库迁移，启动前后端。

   ```sh
   pnpm --filter @xinghe/api run migration:run
   pnpm dev
   ```

4. 打开报销类型页面。顶栏应显示「API 已连接」，空库应显示「暂无数据」。 [报销类型](http://localhost:5173/expense-types)
