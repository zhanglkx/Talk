# 星河报销｜企业费用报销系统（全栈学习项目）

用虚构数据练习企业级全栈开发：员工提交报销单 → 部门主管审批 → 财务审核打款。前端 React + Ant Design，后端 NestJS + PostgreSQL，按业务需要逐步引入 Redis、Nginx、Docker 和 AI。

不是真实的财务系统。代码、测试、文档和日志里只出现虚构的公司、员工和金额。

## 当前状态

已接入员工登录、报销类型管理和草稿的新建、列表、详情与编辑。每位员工只能查看和编辑自己的草稿。登录后页面在内存中保存访问凭证，浏览器通过 HttpOnly Cookie 保存刷新凭证。续期和服务端退出尚未接入，刷新或过期后仍需重新登录。当前版本只用于本地学习。

上一版个人账本已归档为 tag `v1-backend-first`。本项目从 2026-10-27 重新开始，进度见学习计划。

## 文档

- [产品需求](docs/PRD.md)：角色、报销单流程、业务规则和范围
- [13 周学习计划](docs/plan/README.md)：方法、技术栈与引入时机、周路线、企业级清单、进度
- [已完成 W03 登录与鉴权](docs/plan/W03-登录与鉴权.md)
- [当前迭代 W04 双 Token 与角色权限](docs/plan/W04-双Token与角色权限.md)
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

   启动 API 前，分别为 `JWT_SECRET` 和 `JWT_REFRESH_SECRET` 设置独立生成的随机密钥，每份至少 32 字节，勿提交或分享。已有配置需补齐 `JWT_REFRESH_SECRET`。访问凭证的 `JWT_EXPIRES_IN` 以秒为单位，允许 1～900，模板中的 `900` 表示 15 分钟。刷新凭证有效期为 7 天，会话最长 30 天。单独执行数据库迁移或种子脚本无需 JWT 配置。

3. 执行数据库迁移，启动前后端。

   ```sh
   pnpm --filter @xinghe/api run migration:run
   pnpm dev
   ```

4. 打开[登录页](http://localhost:5173/login)。登录后进入报销单列表，顶栏应显示「API 已连接」。迁移会初始化内置角色和权限，新建的开发库仍然没有员工。需要演示账号时，按下方步骤单独启动验收环境。

### 用两名演示员工验收登录

演示数据只写入本机专用库 `expense_test`。`pnpm dev` 会把 API 设为开发模式。验收时使用下面的 API 启动方式，避免两个 API 同时占用同一个端口。

1. 准备好本机的 `expense_test`，在同一终端设置指向它的 `TEST_DATABASE_URL`。首次使用时运行下面两条命令。初始化时按提示输入演示密码，输入不会回显。重复运行会补齐缺少的演示员工和启用演示员工的 `EMPLOYEE` 角色，保留已有密码、启用状态和其他角色。

   ```sh
   NODE_ENV=test pnpm --filter @xinghe/api run migration:run
   pnpm --filter @xinghe/api run seed:test
   ```

   没有可用管理员时，Seed 会给[演示名单](apps/api/src/database/seed-data.ts)中由 `demoAdminUid` 指定的员工追加 `ADMIN`。空库首次运行后有 50 名员工、51 条角色分配。管理员交接后重跑会保留现任管理员。需要首次授权时，如果指定员工已停用或必需权限配置异常，本次初始化会整体回滚。

2. 在该终端设置临时的 `JWT_SECRET`、`JWT_REFRESH_SECRET` 和 `JWT_EXPIRES_IN`，要求同上。测试模式不加载开发配置文件。启动 API。

   ```sh
   NODE_ENV=test pnpm --filter @xinghe/api start
   ```

3. 另开终端运行 `pnpm --filter @xinghe/web dev`。从[演示员工名单](apps/api/src/database/seed-data.ts)取前两名员工的 `uid` 作为登录账号，使用各自初始化时设置的密码。用第一人新建一张草稿，点右上角「退出登录」，再用第二人登录。第二人的列表和搜索结果都不应出现第一人的草稿。
