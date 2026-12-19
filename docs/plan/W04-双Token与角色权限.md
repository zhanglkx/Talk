# W04 双 Token 与角色权限

[S4.4 页面与联调](#s44-页面与联调)已由作者确认验收通过，S4 首次改密完成。当前为 [S5.1 角色与权限设计](#s51-角色与权限设计)。

## 目标与验收

从[上周的复盘](W03-登录与鉴权.md#复盘)接着学。员工打开报销单列表，短期凭证刚好到期。只要登录仍能续期，就能继续看自己的草稿，不用再输入密码。

| 谁在操作 | 页面上能看到什么 | 怎么判断做对了 |
| --- | --- | --- |
| 已登录员工 | 刷新页面后回到原来的草稿详情。凭证到期时，正在填写的表单保留输入 | 续期成功后继续原操作。列表和顶栏同时遇到过期，只发一次刷新请求。保存草稿只产生一张单 |
| 主动退出或无法续期的员工 | 回到登录页，主动退出时不提示过期 | 退出后刷新页面不能自动登录。切换员工后，旧请求和迟到的刷新结果都不能恢复上一个人的身份 |
| 首次登录的员工 | 先进入修改初始密码页，完成后才可进入业务页面 | 改密前直接访问业务接口也会被拒绝。改密后旧密码无法登录，停用账号无法登录或续期 |
| 普通员工与管理员 | 员工可在草稿中选用报销类型。管理员另有部门、员工、角色和报销类型管理入口 | 菜单、路由、按钮与后端权限一致。普通员工直接调用管理接口被拒绝，管理员也不能查看他人的草稿 |

## S1.1 先弄明白无感刷新

**先看一次请求。** W03 登录后，页面把短期访问凭证（Access Token）保存在内存中。查看草稿时，请求带上它。[登录状态](../../apps/web/src/auth/session.ts)发现到期，或[公共请求层](../../apps/web/src/api/http/client.ts)收到受保护接口的 401，就结束这次登录。

W04 计划增加一份专门用于续期的刷新凭证（Refresh Token）。按[总计划](README.md#五企业级清单)，它保存在 HttpOnly Cookie 中。页面脚本读不到它的值，向刷新接口发请求时，浏览器会按 Cookie 规则自动携带它。[MDN 的 HttpOnly 说明](https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Reference/Headers/Set-Cookie#httponly)

**一次续期怎么走。** 员工点击「我的报销单」，列表请求用的访问凭证刚过期，守卫返回 401。页面先保留当前操作，发起一次续期请求。后端单独校验刷新凭证，通过后签发新的访问凭证，同时换发刷新凭证，让旧的失效。这叫[刷新凭证轮换](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2)。页面把新的访问凭证放回内存，用它再查一次列表。员工只点了一次，期间没重新输入密码。

**两个容易混淆的地方。** 按 F5 会清空页面内存，但仍有效的 Cookie 可以保留，页面可先尝试恢复登录，再决定展示哪个页面。刷新接口明确拒绝续期时才结束这次尝试，不能拿它的 401 再触发刷新。网络中断时，页面还无法判断登录是否有效。

用「打开我的报销单」串起下面三个场景。先用自己的话讲清楚浏览器发了什么、后端检查了什么、员工最后看到了什么。

1. **短期凭证到期。** 列表请求收到 401，哪份凭证还能用来续期？续期成功后，原来的列表请求怎么办？
2. **按下浏览器刷新键。** 页面内存清空了，浏览器还保留什么？页面怎样判断应该显示草稿还是登录页？
3. **两份凭证都失效。** 哪一步应该停止尝试？为什么登录时输错密码收到的 401 也不能触发续期？

完成标准是能区分刷新页面和刷新凭证，并讲清上述三条路径。先讨论流程，再按[技术设计模板](templates.md#1-技术设计模板)填写设计。

## 技术设计

### S1.2 续期设计

**一次登录对应一个会话。** 员工在电脑上登录，服务端创建会话。每次续期只换凭证，沿用这次登录的会话。员工在电脑上退出，服务端撤销这个会话，手机上单独登录的会话不受影响。

#### 凭证和有效期

| 对象 | 保存在哪、用来做什么 | 到期时间 |
| --- | --- | --- |
| Access Token | 响应体返回，Web 只放内存。受保护的请求用 Bearer 凭证表明身份 | 签发后 15 分钟，最晚到会话截止时间 |
| Refresh Token | 浏览器保存到 HttpOnly Cookie，服务端只存哈希。每次成功续期都换新 | 从最近一次签发起算 7 天，最晚到会话截止时间 |
| Session | 服务端记录一次登录，关联该次登录先后签发的所有刷新凭证 | 登录时确定 30 天的绝对期限，刷新不延长 |

两种 JWT 都带员工主键 `sub`、会话标识 `sessionId`、用途 `type`、唯一标识 `jti` 和到期时间 `exp`。每次签发生成新的唯一标识，避免同一秒签发出相同凭证。全局守卫只接受 `access`，刷新接口只接受 `refresh`。两处都固定允许的签名算法，分别验签并校验用途、必填字段和过期时间。建议分开签名密钥，见 [JWT 用途隔离](https://www.rfc-editor.org/rfc/rfc8725.html#section-3.12)。

#### 服务端数据

沿用[员工实体](../../apps/api/src/modules/organization/employee.entity.ts)的 UUID 主键。下表使用实体属性名，数据库列按现有习惯用下划线。除标明可空的时间外均必填，时间点统一为 `timestamptz`。

| 表 | 字段与约束 | 何时写入 |
| --- | --- | --- |
| `auth_sessions` | `id` 为 UUID 主键，`employeeId` 为指向 `employees.id` 的 UUID 外键。另有 `createdAt`、`expiresAt`、可空的 `revokedAt` | 登录创建。退出时填写撤销时间，保留记录 |
| `refresh_tokens` | `id` 为 UUID 主键，`sessionId` 为指向 `auth_sessions.id` 的 UUID 外键。数据库保证 `tokenHash` 唯一。另有 `createdAt`、`expiresAt`、可空的 `usedAt` | 登录或续期时新增，初始未使用。成功轮换才填写旧记录的使用时间 |

建议对完整刷新凭证取 SHA-256，存为 64 个十六进制字符，按哈希精确查找。哈希与会话的关联至少保留到会话到期，以便退出时能通过已使用的旧凭证找到原会话。员工停用保留历史，拒绝登录和续期。两张表通过迁移建立，应用也要注册实体。

#### 三个接口

统一使用 POST，三个接口均标记 `@Public()`，允许在没有有效 Access Token 时调用。沿用[全局响应格式](../../apps/api/src/common/interceptors/success-response.interceptor.ts)，成功返回 200，包含 `data` 和 `requestId`。登录和刷新保持[现有 Web 登录调用](../../apps/web/src/api/auth/index.ts)读取的字符串格式。错误沿用 `code`、`message` 和 `requestId`，参数校验可带字段错误。

| 路径 | 请求与身份来源 | 成功结果 | 失败或重复调用 |
| --- | --- | --- | --- |
| `/api/v1/auth/login` | JSON 只收 `uid`、`password`。账号去首尾空白后 1～100 个字符，非空密码保留原样 | 校验账号状态和密码，事务内创建会话及首份刷新凭证。提交后 `data` 返回 Access Token，Cookie 下发 Refresh Token | 400 参数错误。账号不存在、密码错误、员工停用均返回 401「账号或密码错误」，不签发凭证 |
| `/api/v1/auth/refresh` | 无需请求体，从 Cookie 读取 Refresh Token。哈希匹配的记录、会话和已验证的身份必须一致 | 同一会话内轮换。提交后 `data` 返回新 Access Token，Cookie 替换为新 Refresh Token | 凭证缺失、无效、过期、已用，或会话失效、员工停用，均返回 401。失败响应不覆盖新 Cookie |
| `/api/v1/auth/logout` | 无需请求体。仅凭完整 Cookie 值的哈希定位记录，不接受客户端指定的员工或会话 ID | 撤销当前会话，提交后清 Cookie。约定 `data` 为 `null` | 已用或过期的旧凭证仍可定位原会话。已撤销、缺失或无法匹配时也清 Cookie 并返回 200，不能凭空撤销其他会话 |

数据库、签发或提交异常返回 5xx，未提交的写入一起回滚，不发新凭证。退出失败保留再次撤销的机会。接口文档列出响应体、错误和 `Set-Cookie`，不把密码、凭证、Cookie 或完整请求体写入日志。

**Cookie 约定。** 建议同源部署使用 `refresh_token`，设 `HttpOnly`、`SameSite=Strict`、`Path=/api/v1/auth`，省略 Domain，生产 HTTPS 开启 Secure。有效期与刷新凭证剩余时间一致。退出用相同名称、域和路径设置 `Max-Age=0`，见 [Cookie 删除规则](https://www.rfc-editor.org/rfc/rfc6265.html#section-3.1)。对使用 Cookie 的写请求防范跨站请求，按 Web 对外来源核对 Origin，见 [OWASP 来源校验](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html#checking-the-origin-header)。

#### 轮换、退出和并发

1. 刷新时先验签，按哈希找到会话 ID。退出允许用已轮换的记录定位会话。两条路径都在事务中对同一条会话记录加悲观写锁。
2. 拿到锁后按当前时间检查会话是否到期或已撤销。刷新还要重查该会话下的凭证是否存在、未使用且未过期，并核对员工仍启用。等待前读到的状态可能已变化。
3. 刷新将旧凭证标为已用、生成新凭证并保存新哈希，全部成功才提交。退出只撤销本次会话。提交后才写响应和 Cookie。

| 同时发生的操作 | 预期结果 |
| --- | --- |
| 两个请求都用同一份刷新凭证 | 最多一个成功。另一个等到锁后看到旧凭证已用，返回 401 |
| 刷新写入失败 | 本次使用标记也回滚。其他请求重新核对有效期和状态后才可继续 |
| 先刷新，后退出 | 退出通过旧哈希找到同一会话并撤销，新凭证也不能续期 |
| 先退出，后刷新 | 刷新拿锁后看到会话已撤销，拒绝续期 |

#### 页面状态和重试

| 场景 | 页面行为 |
| --- | --- |
| F5 或直接打开草稿详情 | 恢复期间显示加载状态，隐藏旧账号内容。先用 Cookie 续期一次，成功后回原页面，按当前身份重新取数据 |
| Access Token 到期或受保护请求返回 401 | 同页同次登录共用一次续期。保留表单，成功后用新凭证重发原请求，最多一次。旧凭证的 401 迟到时，若本次登录已有新凭证，直接用新凭证重试 |
| 新增草稿 | 只有确认守卫在写入前拒绝了请求才可续期重发。超时或断网导致结果未知时保留输入，提示先核对列表，禁止自动重发 |
| 登录、刷新、退出请求本身失败 | 不进入自动刷新循环。登录 401 留在表单。刷新返回 401 时清除本次登录，回登录页。首次打开页面没有 Cookie 时安静显示登录页。网络故障或 5xx 提示重试，不能据此认定凭证失效 |
| 业务接口返回 403 | 提示无权访问，保留登录状态，不续期 |
| 主动退出或换人 | 立即清空本次登录的内存和业务缓存，取消旧业务请求，停止续期。已有刷新结束后再退出，退出成功才开始新登录，避免各响应覆盖同一 Cookie。主动退出不提示过期，退出失败提示重试 |

请求完成时核对发起时的登录，旧结果不得更新新登录、触发跳转或重发旧账号的操作。这一检查只保护页面内存，浏览器会自行处理 Cookie。公共 HTTP 层处理请求和错误，页面通过认证模块展示提示和导航。S2、S3 的退出流程中，撤销会话阻止再次续期，已签发的 Access Token 在过期前仍可能有效。[S4.1 首次改密](#s41-首次改密设计)另有旧凭证失效要求，跨实例黑名单留到 W08。

### S4.1 首次改密设计

**员工体验。** 新员工用初始密码登录，先看到改密页。未改密就退出，第二天登录仍需先改密。改密成功后，当前设备可以直接进入报销页面，其他设备需要用新密码重新登录。

**S3 的实现。** [员工表](../../apps/api/src/modules/organization/employee.entity.ts)保存密码哈希和启用状态，没有记录初始密码是否已更换。[登录和续期](../../apps/api/src/modules/auth/auth.controller.ts)把访问凭证字符串放在 `data` 里。[页面](../../apps/web/src/App.tsx)恢复登录后可打开报销单，[全局守卫](../../apps/api/src/modules/auth/auth.guard.ts)验证访问凭证后就放行受保护请求。

**员工改密状态。** `employees` 增加非空布尔列 `has_changed_initial_password`，对应实体属性 `hasChangedInitialPassword`，默认 `false`。只在首次改密成功时与新密码哈希一起提交为 `true`。登录、续期、退出和改密失败均不改变它。

| 数据来源 | 处理方式 |
| --- | --- |
| 现有 50 名演示员工 | 新迁移添加列时设置默认值，所有人都要改密，已有密码哈希保留。无需逐条更新 |
| 新增员工或 seed 补齐缺失员工 | 从 `false` 开始，首次登录先改密 |
| 重跑 seed | ID 和登录账号均匹配时跳过，保留密码和改密状态。仅一项匹配时沿用原有冲突检查，避免覆盖其他员工 |

**S4 登录和续期的返回值（作者设计）。** 两个接口成功时，`data` 都改为包含 `accessToken` 和布尔值 `hasChangedInitialPassword` 的对象。沿用外层 `requestId`，刷新凭证仍通过 HttpOnly Cookie 下发。

| 入口 | `false`（待改密） | `true`（已改密） |
| --- | --- | --- |
| 输入账号密码登录成功 | 进入修改初始密码页 | 正常进入报销单列表 |
| 按 F5 或直接打开草稿地址，续期成功 | 进入或停留在改密页，不提前加载草稿 | 恢复原本要访问的业务页面 |

**改密前的访问限制。** 登录守卫先校验访问凭证，用验签后的 `sessionId` 查询会话。会话不存在、已过期、已撤销、与员工不匹配或员工停用时返回 401。通过校验后，将员工 ID 写入请求。只有修改初始密码的方法标记 `@SkipPasswordCheck()`，它只跳过首次改密限制。待改密员工可按原规则续期或退出，续期不会解除改密限制。直接请求受保护的业务接口也要拦截。

**拒绝原因与页面处理。** 以下两种情况都保留登录，不触发续期。其他 403（如请求来源校验失败）沿用原有处理。

| HTTP 状态码 | 整数业务码 `code` | 原因 | 页面处理 |
| --- | --- | --- | --- |
| 403 | 40301 | 尚未修改初始密码 | 进入或停留在改密页，不加载报销数据 |
| 403 | 40302 | 没有操作权限 | 提示无权操作，保留当前登录，不跳转到改密页 |

**修改初始密码。** 沿用作者的 `changePassword` 命名和认证模块路径，接口为 `POST /api/v1/auth/changePassword`。用 Access Token 和有效会话确认员工身份，请求体只传原密码和新密码。原密码必须正确，新旧密码不能相同。即使浏览器自动携带 Refresh Token，改密接口也不依赖它。续期接口仍拒绝已使用的刷新凭证。

**新密码规则。** 长度 8～32 位，含两端。英文大写字母、英文小写字母、数字、特殊字符各至少一个。前端实时提示，后端独立执行相同校验。只对新密码应用这条规则，原密码按原样验证，避免初始密码不符合新规则的员工无法改密。[后端输入校验](../../apps/api/src/modules/auth/dto/change-password.dto.ts#L7)按 Unicode 码点计数，数字限 0～9，标点或符号算特殊字符，空格保留但不充当特殊字符。S4.4 页面沿用这一规则。

**改密失败（作者设计）。** 以下四种情况均以当前登录有效为前提。请求失败时保留登录，不修改密码、改密状态或会话，不换发凭证。

| 场景 | HTTP 状态码 | 提示 |
| --- | --- | --- |
| 原密码输错 | 400 | 原密码错误 |
| 新密码和原密码相同 | 400 | 新旧密码不能相同 |
| 新密码未通过规则校验 | 400 | 新密码不符合规则 |
| 员工已完成首次改密，又用有效会话调用首次改密接口 | 409 | 已经完成首次改密 |

若另一台设备已完成改密，导致本次请求使用的旧会话被撤销，则先按会话失效返回 401。前三种输入问题建议用 `fieldErrors` 定位到对应输入框，新密码不合规时补充具体未满足的规则。

**改密后保持当前设备登录。** 在[同一事务](#首次改密的事务与行锁)内更新密码和改密状态，撤销该员工全部旧会话，为发起改密的设备新建会话并签发两份凭证。提交成功后返回 200，`data` 包含新的 `accessToken` 和值为 `true` 的 `hasChangedInitialPassword`，新刷新凭证通过 HttpOnly Cookie 下发。其他设备的旧凭证既不能通过守卫，也不能再续期。

**旧密码登录与改密并发（作者设计）。** [登录首次查询员工](../../apps/api/src/modules/auth/auth.service.ts#L58)时对该员工行加悲观读锁，校验密码和创建会话都在同一个事务中完成。改密对同一行加悲观写锁。两台设备可以同时登录，登录与改密需要相互等待。见[并发评审](#旧密码登录与改密并发)。

**联调重点。** [跨设备](#跨设备改密与续期)和[同一会话](#同一会话改密与续期)的改密与续期已推演。联调时检查迟到的续期响应是否影响新登录。改密结果未知时禁止自动重发。

### S4.2 识别与限制

| 顺序 | 完成标准 | L1 提示 |
| --- | --- | --- |
| 先做员工字段和迁移 | 专用库升级后已有 50 人均待改密，密码哈希不变。新增员工默认待改密。模拟一人已改密后重跑 seed，人数、密码和各自状态都不变。仅身份部分匹配仍报冲突 | 从[员工实体](../../apps/api/src/modules/organization/employee.entity.ts)入手，核对[演示员工类型](../../apps/api/src/database/seed-data.ts#L12)和[初始化逻辑](../../apps/api/src/database/seed-employees.ts#L15)。另建迁移，保留旧迁移 |
| 再接登录、续期和守卫 | 登录和续期都返回最新状态，OpenAPI 同步。待改密账号读写草稿均返回 403 和业务码 40301，无新增记录。停用或会话失效返回 401。已改密员工仍只能读写自己的草稿 | 对照[登录服务](../../apps/api/src/modules/auth/auth.service.ts#L51)和[守卫](../../apps/api/src/modules/auth/auth.guard.ts#L29)。用专用库准备两种改密状态，角色权限校验留到 S5 |

### S4.3 修改初始密码

同一员工在电脑和手机上登录，电脑发起改密。两端的员工 ID 相同，会话 ID 不同。即使电脑通过了守卫，也可能在等待数据库锁时退出登录。改密事务需要复查电脑的那次登录，手机仍在线不能代替这项检查。

| 顺序 | 完成标准 | L1 提示 |
| --- | --- | --- |
| 1. 传递当前会话 | 守卫放行后，后续代码能取得已验证的员工 ID 和当前会话 ID。同一员工的两次登录能区分，请求体不能指定身份。原有报销接口仍能取得申请人 | 对照[守卫放行处](../../apps/api/src/modules/auth/auth.guard.ts#L101)、[请求类型](../../apps/api/src/common/request-context.ts#L5)和[申请人身份的读取方式](../../apps/api/src/modules/expense-reports/applicant-identity.ts#L5) |
| 2. 校验密码输入 | 请求体只收原密码和新密码，保留原始输入。仅新密码检查长度和四类字符，覆盖 7、8、32、33 位及各缺一类的情况 | 参考[登录请求](../../apps/api/src/modules/auth/dto/login.dto.ts)和[请求体校验](../../apps/api/src/common/validation/request-body.ts)，核对[新密码规则](#s41-首次改密设计) |
| 3. 执行改密事务 | 先锁员工，再锁当前会话并复核。成功时更新密码和改密状态，撤销本人全部旧会话，创建新会话并签发双 Token。失败时全部回滚 | 对照[事务与行锁](#首次改密的事务与行锁)和[失败分支](#改密失败分支评审)，区分失效会话的 401 和有效会话重复改密的 409 |
| 4. 接入改密接口 | `POST /api/v1/auth/changePassword` 需要有效访问凭证，不依赖刷新凭证。成功返回 200、新的 `accessToken` 和 `hasChangedInitialPassword: true`，提交后通过 HttpOnly Cookie 下发刷新凭证。失败不换发，OpenAPI 与实际响应一致 | 用 `@SkipPasswordCheck()` 仅跳过首次改密限制。核对[认证控制器](../../apps/api/src/modules/auth/auth.controller.ts)的来源检查和 Cookie 写入时机 |
| 5. 验证并发和回滚 | 两台设备同时改密最多一次成功。成功后旧密码、所有旧会话和旧刷新凭证失效，新密码能登录，新会话可访问业务接口。签发或写入失败时原密码、改密状态和原会话均保留 | 在本机专用库复验[旧密码登录](#旧密码登录与改密并发)、[跨设备续期](#跨设备改密与续期)和[同会话续期](#同一会话改密与续期) |

### S5.1 角色与权限设计

作者选择用五张表学习 RBAC（Role-Based Access Control，基于角色的访问控制）。保留已有的员工表 `employees`，增加角色表 `roles` 和权限表 `permissions`。两张关联表中，`employee_roles` 记录员工担任哪些角色，`role_permissions` 记录每个角色能做哪些事。

**请求与撤权。** [登录守卫](../../apps/api/src/modules/auth/auth.guard.ts#L101)确定员工身份。受保护的操作按员工 ID 查询当前生效的角色和权限。只要一个已启用的角色仍授予该项已启用的权限，员工就能执行该操作。撤权提交后，下次检查按新授权判断。草稿始终只允许申请人本人访问。

**关联表约束。** 两张表只保存当前授权，各用两个外键组成一个联合主键，不另设 `id`。两列都不能为空，同一组合只能出现一次。`is_required` 不参与判重。

| 关联表 | 联合主键 | 两列分别引用 |
| --- | --- | --- |
| `employee_roles` | `(employee_id, role_id)` | `employees.id`、`roles.id` |
| `role_permissions` | `(role_id, permission_id)` | `roles.id`、`permissions.id` |

**角色标识。** 后端用 `roles.code` 识别内置角色，禁止管理员修改 `EMPLOYEE` 和 `ADMIN` 的编码。`roles.name` 用于展示。编码和名称各自唯一，停用角色也参与唯一性检查。

**权限标识。** 后端用 `permissions.code` 识别操作，`permissions.name` 用于展示。管理员从已有权限中为角色授权。

**核心权限与必需授权。** 以下两个布尔字段由系统初始化或迁移维护，管理员不能修改。后端依据已有记录判断操作是否允许。

| 保护字段 | 为 `true` 时的规则 | 示例 |
| --- | --- | --- |
| `permissions.is_core` | 禁止将该权限的 `enabled` 改为 `false` | 查询报销类型、分配角色必须保持启用 |
| `role_permissions.is_required` | 禁止撤销该角色的这项授权，批量调整权限时也必须保留 | `EMPLOYEE` 必须能查询报销类型，`ADMIN` 必须能分配角色 |

同一权限授给不同角色时，每条授权单独判断。例如管理员已经通过 `EMPLOYEE` 获得查询权限。即使另给 `ADMIN` 授予同一权限，也可以撤销这条额外授权。初始化时只需给 `EMPLOYEE` 授予查询权限。

**报销类型的初始授权。** 五项权限初始均启用。每位启用员工都通过 `EMPLOYEE` 获得查询权限，财务无需额外授权。只有 `ADMIN` 可以获得四项维护权限。

| 操作 | `permissions.code` | 初始授权角色 | `permissions.is_core` | `role_permissions.is_required` |
| --- | --- | --- | --- | --- |
| 查询 | `expense_type:read` | `EMPLOYEE` | `true` | `true` |
| 新增 | `expense_type:create` | `ADMIN` | `false` | `false` |
| 编辑 | `expense_type:update` | `ADMIN` | `false` | `false` |
| 停用 | `expense_type:disable` | `ADMIN` | `false` | `false` |
| 启用 | `expense_type:enable` | `ADMIN` | `false` | `false` |

停用维护权限不会改变已有报销类型的启用状态。员工仍能选择已启用的类型填单。若没有可用类型，需先让管理员具备新增或启用权限，再新增或启用合适的类型，员工才能填写新明细。

**部门主管。** 部门的 `manager_id` 可为空，指定时核对员工存在、已启用且属于本部门。主管调离或停用时，在同一事务内清空原部门仍指向本人的主管设置。详见[主管设置评审](#s51-部门主管的设置)。

| 设计项 | 评审时需要讲清楚的问题 |
| --- | --- |
| 功能权限 | 对照[角色规则](../PRD.md#2-角色)，列出普通员工、财务、管理员和兼任者对报销类型的五种操作。怎样保证每位员工都有填单所需的权限？谁能查看他人的草稿？ |
| 五张表与约束 | 角色和权限分别用什么标识？两张关联表各引用什么，怎样防止重复分配和引用不存在的记录？ |
| 请求与撤权 | 从[已验证的员工身份](../../apps/api/src/modules/auth/auth.guard.ts#L101)出发，怎样判断能否新增类型？多个角色都授予同一权限时，撤掉其中一个会怎样？ |
| 管理员保护 | 后端禁止停用 `ADMIN` 角色。撤销个人角色、停用账号或调整角色权限后，如何保证仍有人能分配管理员角色？ |
| 主管与部门 | 如何保证每部门最多一位主管且属于本部门？主管调离或停用时如何处理？ |
| 迁移 | 如何初始化角色、权限和关联，确定首位管理员，为现有员工保留原有账号和草稿归属？ |

设计评审通过后进入 S5.2。先用报销类型的查询、新增、编辑、停用和启用验证后端权限。检查无权写入时返回 403 和业务码 40302，数据不变，员工仍能正常填草稿。

## 业务边界

依据 [PRD 的角色规则](../PRD.md#2-角色)，每个人都能报销自己的费用。财务、系统管理员是可叠加的账号角色。主管由部门指定，每部门最多一位，必须属于该部门。主管调离或停用时清空该部门的主管设置。账号由管理员创建，停用保留历史单据。

每个启用账号在 `employee_roles` 中都应有且仅有一条 `EMPLOYEE` 分配，基础报销权限通过这个角色授予。新建账号时自动分配，迁移时为已有的启用账号补齐。财务和管理员也保留 `EMPLOYEE`。

停用账号时清除该员工的全部角色分配。重新启用时只自动分配 `EMPLOYEE`，员工仍能办理自己的报销。财务和管理员权限需要按新岗位重新分配，原主管身份也不会自动恢复。

本周只处理登录续期、退出、首次改密、组织维护和功能权限。提交审批与已提交单据的可见范围留到 W05，登录限流和通用幂等留到 W06，跨实例的访问凭证黑名单留到 W08。

## 小步安排

每步控制在两小时内，超时再拆。各功能先评审作者设计，再编码、补测试和记录结果。

| 小步 | 完成标准 | L1 提示 |
| --- | --- | --- |
| S1.1 理解无感刷新 | 讲清访问凭证到期、重载页面、无法续期这三种情况 | 从上面的草稿列表场景开始 |
| S1.2 续期设计 | 确定登录、刷新、退出的契约和失败分支，说明轮换与并发的处理 | 画一条从登录到退出的时间线 |
| S2.1 登录 | 登录成功能获得两份用途不同的凭证。原有三类登录失败仍返回一致的提示 | 核对响应体、Cookie 和登录接口文档 |
| S2.2 刷新 | 有效凭证可续期，已轮换、失效或已退出的刷新凭证不能再续期。并发使用同一凭证最多成功一次 | 对照数据库事务和并发更新 |
| S2.3 退出 | 主动退出后，同一登录无法再续期。验证浏览器端和服务端各自的状态 | 区分本地清空和服务端失效 |
| S3.1 恢复登录 | 刷新页面仍能打开本人草稿详情，恢复期间不闪现其他账号内容 | 核对路由判断登录的时机 |
| S3.2 并发与失败 | 同页多个请求共用一次续期。续期失败不会循环请求，换账号不串数据，保存不重复 | 分别验证查询、保存、登录和刷新请求 |
| [S4.1 首次改密设计](#s41-首次改密设计) | 说明账号状态、接口、访问限制、改密前后的会话和失败处理，设计评审通过 | 先推演没改密就退出的情况 |
| [S4.2 识别与限制](#s42-识别与限制) | 新旧员工按设计识别。改密前直接读取或保存草稿都被拒绝，已改密员工可正常使用 | 对照登录、续期和业务请求 |
| [S4.3 修改初始密码](#s43-修改初始密码) | 只能修改本人的密码。成功后旧密码失效，新密码可登录。验证失败回滚、并发提交和两台设备的会话 | 分别检查密码、改密状态和凭证 |
| [S4.4 页面与联调](#s44-页面与联调) | 首次登录、刷新和直达业务地址均不能跳过改密。失败可重试，成功后按设计进入下一页，正常员工仍能恢复原地址 | 用待改密和已改密的账号分别验证 |
| [S5.1 角色与权限设计](#s51-角色与权限设计) | 用五张表解释功能授权和撤权，明确部门主管的设置规则和迁移方案 | 比较撤销某人的角色和撤销某个角色的权限 |
| S5.2 权限校验 | 后端拒绝无权操作。普通员工仍能查询填写草稿所需的类型，维护操作仅管理员可用 | 对照类型查询与新增、编辑、停用 |
| S6.1 部门维护 | 管理员能维护部门、指定和更换主管，拒绝跨部门指派 | 检查一个部门的主管人数 |
| S6.2 员工与角色维护 | 管理员能建账号、调部门、停用和分配角色，原有单据归属不变。重新启用后能报销，旧岗位权限不自动恢复 | 核对主管调离、最后一名管理员保护、停用后重新启用 |
| S6.3 菜单、路由与按钮 | 分角色核对入口和操作，直接打开无权页面也有明确反馈 | 区分未登录和已登录但无权操作 |
| S7 验收与评审 | 运行自动检查，核对浏览器续期、退出、改密、权限与双账号隔离，按清单复查 | 对照[小步与周验收](../../.kiro/steering/step-gate.md) |

## 评审重点

核对刷新凭证轮换、退出与换人时的并发结果，检查凭证是否进入日志。复查登录和刷新接口的 OpenAPI 描述与实际响应。逐项核对前端可见入口和后端授权，回归 W03 的草稿归属。

### 退出登录评审后的改进重点

2026-12-17 · 根据 [S2.3 退出](#s23-退出)的初稿和验收结果整理。初稿已经做到了在事务里锁住会话、拿到锁后再判断时间、等服务端处理成功后再清除 Cookie。下一步最值得练习的是**写代码前，先说清楚每种情况下用户应该看到什么、数据库应该发生什么变化**。

| 优先级 | 练习项 | 初稿中遇到的问题 | 下次写接口时怎么自查 |
| --- | --- | --- | --- |
| 最高 | 业务边界与重复操作 | 沿用了刷新的判断，缺少 Cookie 或会话已撤销就返回 401 | 先写出操作目标。同样缺少 Cookie，刷新应返回 401，退出应返回 200。重复退出不改首次撤销时间。数据库故障则返回 5xx，保留 Cookie 供重试 |
| 高 | 判断校验结果 | 用哈希值是否为空判断凭证是否存在，空字符串也能算出哈希 | 每次校验前先问“这一步能证明什么？”退出时要查到哈希匹配的记录才能确定会话。用过或过期的旧凭证也能定位原会话 |
| 高 | 处理空值 | 查不到凭证时，可选链把 `undefined` 传给了下一次查询，当前 TypeORM 会报错 | 发起下一次查询前确认必需的 ID 已取得。查不到记录时按业务规则提前结束，查询本身失败时让异常向上传递 |
| 高 | 数据库更新 | `update` 的筛选条件和更新内容都留空，TypeORM 拒绝执行 | 先说清楚“哪张表、哪一行、改哪个字段”。退出只按会话 ID 更新 `auth_sessions` 的 `revokedAt`。用同一员工在电脑和手机分别登录，检查手机还能续期 |
| 高 | 接口返回值 | 直接返回没有业务数据的 Service 结果，JSON 响应缺少 `data` | 对照接口文档查看实际响应。Service 完成撤销，Controller 明确返回 `null`，确认最终 JSON 同时包含 `data` 和 `requestId` |
| 中 | 查询字段 | 查了后续没有使用的凭证 ID 和员工 ID | 为每个查询字段指出使用位置。退出时查凭证只需会话 ID，查会话只需 ID、到期时间和撤销时间 |
| 中 | 公共配置 | 设置和清除 Cookie 各维护一份配置，改路径时容易漏改一处 | 原来的 `clearCookie` 也能清除 Cookie。把名称和作用范围集中维护，按本项目约定用 `Max-Age=0` 清除，再看浏览器下一次请求是否还携带它 |

**下次练习时，先推演一次“刷新和退出同时发生”。** 分别写出刷新先拿锁、退出先拿锁时，原会话、新凭证和另一台设备会怎样。再对照[退出服务](../../apps/api/src/modules/auth/auth.service.ts#L223)、[退出接口](../../apps/api/src/modules/auth/auth.controller.ts#L95)、[连库测试](../../apps/api/test/auth-service.integration-spec.ts#L153)和[接口测试](../../apps/api/test/auth.e2e-spec.ts#L202)检查自己的判断。

## 面试题

项目完成后集中作答。

1. 刷新页面和刷新凭证有什么区别？为什么页面内存清空后仍能恢复登录？
2. 刷新凭证为什么要轮换？两个请求同时续期时，如何验证结果？
3. 列表、顶栏和保存操作同时收到 401，如何避免重复续期与重复写入？
4. 退出时，浏览器和服务端各要处理什么？已签发的访问凭证何时失效？
5. 为什么隐藏按钮还需要后端检查？首次登录改密如何限制直接调用业务接口？
6. 为什么主管由部门指定，财务和管理员却可以作为账号角色？角色权限和草稿归属有什么区别？

## 复盘

验收后由作者按[复盘模板](templates.md#2-复盘模板)填写。

## 进度与证据

2026-12-15 S1.1 概念验收通过。对照 W03 的到期计时、受保护请求的 401 处理和[全局守卫](../../apps/api/src/modules/auth/auth.guard.ts)，核对作者对前后端流程的复述。

- 作者已讲清后端续期流程。刷新接口用 `@Public()` 跳过全局守卫对 Access Token 的检查，后端仍要单独校验 Cookie 中的 Refresh Token。校验通过后换发两份凭证，旧的 Refresh Token 失效。
- 查询草稿遇到访问凭证过期，续期成功后，前端用新的 Access Token 重新请求列表。
- 按 F5 后，内存中的 Access Token 消失了。如果 Cookie 中的 Refresh Token 仍有效，页面可以调用刷新接口恢复登录。
- Refresh Token 也过期时，前端清除登录状态并跳转到登录页。刷新接口返回的 401 不能再次触发续期，否则会陷入死循环。
- 本步只核对理解，尚未实现或运行双 Token 测试。

### S1.2 设计验收

2026-12-15 **通过**。按[技术设计模板](templates.md#1-技术设计模板)和[小步安排](#小步安排)复核作者的[续期设计](#s12-续期设计)，本次验收范围为设计。

| 验收项 | 核对方式与结果 |
| --- | --- |
| 登录、刷新、退出 | 通过。逐项核对路径、身份来源、过期时间、响应和错误。复查[登录参数](../../apps/api/src/modules/auth/dto/login.dto.ts)、[服务端响应包装](../../apps/api/src/common/interceptors/success-response.interceptor.ts)和[前端解包](../../apps/web/src/api/auth/index.ts)，登录成功时保留原有字符串契约 |
| 轮换、并发和有效期 | 通过。用独立 JavaScript 内存模型按获得会话锁的先后顺序推演，12 项断言通过。覆盖同一凭证两种抢锁顺序、刷新与退出两种顺序、回滚、重复退出与其他会话隔离、无凭证退出、停用、7 天到期、满 29 天、剩 5 分钟和满 30 天 |
| 页面和失败分支 | 通过。沿着恢复登录、三个 401 共用刷新、刷新失败、403、换人和保存超时逐项推演。明确何时保留输入、何时结束登录、何时禁止重发 |

**未验证项**包括实际签发两份凭证、数据库事务及锁等待、Cookie 写入与清除、浏览器重载及换人。模型只检查约定的状态变化，以上行为分别在 S2、S3 实现后验证。

<details>
<summary>展开 S1.2 讨论记录，查看设计如何演进</summary>

2026-12-15 初步方案。对照 PostgreSQL 默认隔离级别下的[行锁等待与条件复查规则](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED)，核对作者对两个请求同时使用同一份刷新凭证的推演。

- 作者提出每份刷新凭证记录员工 ID、凭证哈希、过期时间和失效标记。该方案能识别已用过但尚未到期的旧凭证。
- 两个请求在各自的事务中对同一条记录加悲观写锁。先拿到锁的请求将旧凭证标记为失效并保存新凭证。提交后，等待的请求查不到有效的旧凭证，拒绝续期。
- 保存新凭证失败时，事务回滚，旧凭证的失效标记也随之撤销。等待的请求仍需检查凭证是否已经过期。
- 同一份凭证最多成功续期一次的设计可行。当前只评审设计，尚未编码或运行并发测试。

2026-12-15 S1.2 退出与刷新并发。参考[会话管理](https://supabase.com/docs/guides/auth/sessions)和[刷新凭证轮换](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2)，讲解了同一次登录中的新旧凭证如何关联，并推演刷新先完成、退出先完成两种顺序。待作者确认退出范围和迟到的刷新响应如何处理。本次为概念讲解，尚未验收。

2026-12-15 S1.2 迟到的刷新响应。核对 W03 [请求层](../../apps/web/src/api/http/client.ts)和[登录状态](../../apps/web/src/auth/session.ts)，确认退出会清空当前登录并中止关联请求。作者提出刷新前记住当次登录，响应返回时仍是同一次登录才更新访问凭证。用独立的 JavaScript 示例验证对象引用比较，原登录仍在时匹配，退出后和同一员工重新登录后均不匹配。示例仅验证内存判断，双 Token 流程和浏览器 Cookie 行为尚未实现或验证。

2026-12-15 S1.2 Cookie 更新顺序。作者指出页面忽略旧响应仍无法阻止浏览器处理 `Set-Cookie`。对照 [Cookie 覆盖规则](https://www.rfc-editor.org/rfc/rfc6265.html#section-4.1.2)推演退出和换账号两种场景。讨论了服务端撤销当前会话、客户端依次完成刷新、退出和新登录的方案。待浏览器验证退出后无法恢复旧账号、换账号后新登录仍可续期。本次只讨论设计。

2026-12-15 S1.2 多个查询同时收到 401。作者提出三个查询共用一次续期，成功后分别用新访问凭证重试。对照本周验收标准，成功路径可行。失败时需区分刷新接口明确拒绝续期和网络中断，后者无法判定登录已失效。

2026-12-15 S1.2 新增草稿的重试条件。对照[全局守卫](../../apps/api/src/modules/auth/auth.guard.ts)、[新增草稿入口](../../apps/api/src/modules/expense-reports/expense-reports.controller.ts)和[前端重试策略](../../apps/web/src/query-client.ts)，作者对两种情况的判断正确。守卫在保存前因访问凭证过期返回 401，同一次登录续期成功后可重发一次。请求超时则保存结果未知，不能自动重发，以免重复建单。本次仅评审设计，尚未实现或测试双 Token 重试流程。

2026-12-15 S1.2 无权限时的页面处理。对照 [PRD 角色规则](../PRD.md#2-角色)和 HTTP 对 [401](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.2)、[403](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.4) 的定义，作者对普通员工访问员工管理接口的判断正确。收到权限不足的 403 时提示无权访问，保留登录状态，不触发续期。该场景完成概念核对，尚未验证实际接口和页面。S1.2 仍需明确登录、刷新和退出接口的请求、响应及失败处理。

2026-12-15 S1.2 登录成功时的响应和存储。作者提出在响应体返回有效期 15 分钟的 Access Token，通过 HttpOnly Cookie 下发有效期 7 天的 Refresh Token。会话记录关联员工，刷新凭证记录通过会话 ID 关联本次登录，保存哈希、到期时间和使用时间。对照总计划，交付方式和关联关系可行。评审补充了会话撤销时间与凭证使用时间的区别。

2026-12-15 S1.2 有效期。作者选择每次成功续期后重新计算 7 天，本次登录从创建会话起最长 30 天。为保证到期必须重新登录，两份凭证的到期时间都应受会话截止时间限制。用独立时间算例核对连续续期的边界。登录满 29 天时，新刷新凭证最多还有 1 天。距截止时间只剩 5 分钟时，两份新凭证最多还有 5 分钟。到达截止时间后拒绝续期。本次仅验证计算，未修改登录实现或运行双 Token 测试。

2026-12-15 S1.2 刷新接口。作者提出用 `@Public()` 跳过访问凭证校验，从 Cookie 验证刷新凭证，在事务中锁定会话、校验员工和凭证状态、轮换凭证，提交后再返回两份新凭证。对照[现有守卫](../../apps/api/src/modules/auth/auth.guard.ts)和并发场景，主流程可行。评审补充两点。两种 JWT 要区分用途，拿到会话锁后要重新读取并检查刷新凭证的使用和过期状态。凭证无效返回 401，服务异常单独处理。仅评审设计，尚未验证接口及并发行为。

2026-12-15 S1.2 退出接口。作者提出退出时跳过 Access Token 校验，用 Cookie 中的刷新凭证哈希定位本次会话，在事务中加锁撤销，提交后清除 Cookie。对照[幂等语义](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2)和[删除 Cookie 的规则](https://www.rfc-editor.org/rfc/rfc6265.html#section-3.1)，核对了以下场景。

- 刷新先完成时，已使用的旧凭证仍可通过保存的哈希找到原会话。撤销该会话后，新凭证也不能续期。
- 会话已撤销或请求没有可识别的凭证时，可以清除本地 Cookie 并返回成功。没有凭证时无法确认或撤销其他会话。删除时须匹配原 Cookie 的名称、Domain 和 Path。
- 数据库故障导致无法确认撤销结果时，应报告服务异常，允许重试。退出接口的设计思路可行，尚未运行接口、并发或浏览器测试。

</details>

### S2.1 登录

2026-12-16 **验收通过**。[登录服务](../../apps/api/src/modules/auth/auth.service.ts)已在同一事务内创建会话、签发两份凭证并保存刷新凭证的哈希。事务提交后，[登录接口](../../apps/api/src/modules/auth/auth.controller.ts)通过响应体交付访问凭证，通过 HttpOnly Cookie 交付刷新凭证。续期和服务端退出分别留在 S2.2、S2.3。

1. **实体和迁移。** 在[认证模块](../../apps/api/src/modules/auth/)建立 `AuthSessionEntity` 和 `RefreshTokenEntity`，对照[员工实体](../../apps/api/src/modules/organization/employee.entity.ts)检查外键、可空时间和哈希唯一约束。分别核对[迁移扫描](../../apps/api/src/database/create-migration-data-source.ts)与[应用实体注册](../../apps/api/src/modules/organization/organization.module.ts)。
2. **登录与守卫。** 保留原有密码校验和三种失败提示，验证同一事务创建会话和首份凭证。登录成功后检查响应体、Cookie、签名用途和有效期，确认刷新凭证不能通过业务守卫。
3. **接口契约。** 对照实际响应补充登录 OpenAPI 和错误说明，更新生成的 Web 类型。复测参数错误、三类登录失败、签发或落库失败和双账号隔离。

**已完成的检查**

- [登录接口测试](../../apps/api/test/auth.e2e-spec.ts)新增客户端指定 `sessionId` 返回 400 的场景。同步检查该场景、三类登录失败 401 和签发异常 500 均未发送 `Set-Cookie`。登录和守卫接口测试从 15 项增至 16 项，复测全部通过。
- 首次运行时 pnpm 子进程使用 Node 20.11.1，缺少 `styleText`。用 `volta run --node 26.13.0` 指定项目版本后恢复。接口与 Web 测试首次在沙箱内监听本机地址报 EPERM，获准后重新运行通过。
- 全量回归分别运行 `pnpm --filter @xinghe/api run test`、`pnpm --filter @xinghe/api run test:e2e` 和 `pnpm --filter @xinghe/web run test`，通过 127/127、101/101 和 58/58。接口测试的内部错误和唯一约束日志来自预设的 500 用例。API 类型检查、改动测试文件的 oxlint 和 Prettier、文档本地链接及表格列数检查和 `git diff --check` 通过。
- 本次保留 W03 登录实现。成功下发刷新凭证、真实数据库约束和回滚、浏览器行为待实现后验证，S2.1 尚未验收。

2026-12-16 **S2.1 登录与守卫复测**。在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --config ./vitest.config.e2e.ts test/auth.e2e-spec.ts test/auth-guard.e2e-spec.ts`。首次因沙箱禁止监听本机地址而失败，获准重跑后 16/16 通过，包括客户端指定 `sessionId` 时返回 400 且不下发 Cookie。测试使用模拟数据源。会话实体文件仍为空，刷新凭证实体和两张表的迁移尚未实现，数据库约束与双凭证签发未验证。

2026-12-16 **S2.1 会话实体初审未通过**。在 `apps/api` 运行 `node node_modules/typescript/bin/tsc --noEmit --incremental false -p tsconfig.json` 通过。离线构建 TypeORM 元数据并用 `getSql()` 核对默认查询，外键正确指向 `employees.id`，但 `employee_id` 可空，`employeeId` 映射为对象。两个业务时间被标为软删除列，查询自动添加 `expires_at IS NULL`，会漏掉已设置到期时间的有效会话。创建时间命名也与设计不符。待修正后复验，尚未执行迁移或连库验证。

2026-12-16 **S2.1 会话实体复查未通过**。复跑上述类型检查通过。离线核对 TypeORM 元数据和默认 SQL，命名、员工外键非空约束和到期时间已修正，默认查询不再过滤 `expires_at`。用模拟查询行验证实体映射，未加载员工时 `employeeId` 为 `undefined`，加载后为员工对象，均未得到 UUID 字符串。`revoked_at` 仍映射为非空列。`oxlint --type-aware src/modules/auth/auth-session.entity.ts` 报 1 条未使用导入警告。未执行迁移或连库验证。

2026-12-16 **S2.1 拆分员工 ID 与关联属性后复查未通过**。复跑类型检查通过，oxlint 仍提示未使用的 `DeleteDateColumn`。离线核对 TypeORM 元数据、插入和联表 SQL，模拟查询能读到字符串 ID，但 `emplyee_id` 与外键 `employee` 分成了两列，`revoked_at` 仍不可空。仅在内存中统一列名并允许撤销时间为空后，映射符合设计的 5 列，联表与普通查询读到的员工 ID 一致。未改实体，未执行迁移或连库验证。

2026-12-16 **S2.1 会话实体仍待统一外键列名**。API 类型检查、实体文件的 oxlint 和 Prettier 检查通过，`revoked_at` 已可空。离线对比 TypeORM 的列映射和 `getSql()`，当前 `employeeId` 读写 `employee_id`，联表却使用另一列 `employee`。仅在内存中把关联列名改成 `employee_id` 后，两处复用同一列，映射由 6 列变为 5 列。未执行迁移或连库验证。

2026-12-16 **S2.1 会话实体映射复验通过**。复跑 API 类型检查和实体文件的 oxlint、Prettier 检查通过。离线检查 TypeORM 元数据，当前实体共 5 列，只有 `revoked_at` 可空，唯一的 `employee_id` 指向 `employees.id`。用模拟结果行复验，普通查询可读到 `employeeId`，加载员工后 `employee.id` 与其一致。刷新凭证实体、迁移、应用注册和真实数据库读写待验证，S2.1 仍在进行中。

2026-12-16 **S2.1 刷新凭证实体初审未通过**。在 `apps/api` 复跑 API 类型检查、`oxlint --type-aware` 和 `prettier --check`，类型和新实体文件的静态检查通过。离线检查 TypeORM 元数据和 `getSql()`，`sessionId` 与关联属性共用指向 `auth_sessions.id` 的 `session_id`。但插入语句两次列出 `expires_at`，更新 `usedAt` 也会写入到期时间列。使用时间的类型未包含空值，哈希列缺少唯一约束和长度限制。仅在内存中调整映射后，模拟未使用和已使用两种记录均能独立读出到期时间与使用时间。未执行迁移或连库验证。

2026-12-16 **S2.1 刷新凭证实体复查仅剩列名待修正**。复跑 API 类型检查及实体文件的 oxlint、Prettier 检查通过。离线检查 TypeORM 元数据、生成的 SQL 和模拟查询结果，确认外键映射正确，`token_hash` 为 `varchar(64)` 且有单列唯一约束，使用时间可空并与到期时间独立。列名检查未通过，生成的 SQL 使用 `usedAt`。仅在内存中改为 `used_at` 后复验通过。未执行迁移或连库验证。

2026-12-16 **S2.1 刷新凭证实体映射复验通过**（`e1ca1af`）。[刷新凭证实体](../../apps/api/src/modules/auth/refresh-token.entity.ts)的 `usedAt` 已映射到 `used_at`。离线复查 TypeORM 元数据和生成的 SQL，6 个列名互不重复，只有 `used_at` 可空，会话外键和哈希唯一约束符合设计。模拟未使用和已使用两种记录均能正确读出时间，更新使用时间只写 `used_at`。在 `apps/api` 运行 `tsc --noEmit --incremental false -p tsconfig.json`、`oxlint --type-aware src/ test/`、实体文件的 `prettier --check` 均通过，`vitest run` 单测 127/127 通过。两张表尚未迁移，应用实体注册和真实数据库约束待验证，S2.1 仍在进行中。

2026-12-16 **S2.1 认证模块实体注册复验通过**（[工作区草稿](../../apps/api/src/modules/auth/auth.module.ts)）。离线装配 `AppModule`，用 TypeORM 构建映射，确认 Nest 能提供两个仓库，刷新凭证关联会话，会话关联员工。仅在内存中移除认证模块的 `forFeature()` 后，数据源的实体数从 7 降为 5，恰好少了这两个实体。单独关闭 `autoLoadEntities` 后，当前配置加载 0 个实体。

- 首测时模块单测缺少数据源，登录接口测试的模拟数据源无法创建仓库。补齐[模块单测](../../apps/api/test/unit/auth-module.spec.ts)和[接口测试](../../apps/api/test/auth.e2e-spec.ts)的依赖，新增一条用例检查两个实体及对应仓库的注册情况。保留业务代码。
- 在 `apps/api` 运行 `tsc --noEmit --incremental false -p tsconfig.json`、`oxlint --type-aware src/ test/` 和改动文件的 `prettier --check` 均通过。沙箱禁止监听端口，pnpm 子进程使用 Node 20.11.1 时缺少 `styleText`。用 Node 26.13.0 直接运行 `node node_modules/vitest/vitest.mjs run` 和追加 `--config ./vitest.config.e2e.ts` 的接口测试，分别通过 128/128、101/101。
- 本机 PostgreSQL 拒绝连接，未执行迁移，真实表约束和读写未验证。S2.1 仍在进行中，下一步生成并检查两张表的迁移。

2026-12-16 **S2.1 已生成并检查[会话和刷新凭证迁移](../../apps/api/src/database/migrations/1797391945077-CreateAuthSessionsAndRefreshTokens.ts)，尚未执行**。通过 `brew services run postgresql@18` 启动本机 PostgreSQL。在 `NODE_ENV=test` 下显式指定本机 `expense_test`，连接设为只读。生成前后用 `migration:show` 和只读 SQL 核对，原有 4 条迁移均已执行，新增 1 条待执行。库内仍是 5 张业务表和迁移记录表。

- pnpm 嵌套构建仍使用 Node 20.11.1，因缺少 `styleText` 退出。在 `apps/api` 下改用 Node 26.13.0 直接执行 `node node_modules/@nestjs/cli/bin/nest.js build` 和 `node scripts/migration.mjs migration:generate -d dist/database/data-source.js src/database/migrations/CreateAuthSessionsAndRefreshTokens`。格式化后重新构建、API 类型检查、oxlint、迁移文件 Prettier 检查和 API 单测 128/128 通过。
- 用模拟 QueryRunner 离线核对升级和回滚各 4 条 SQL。升级只新建两张表并添加两条外键，哈希唯一，只有撤销时间和使用时间可空。回滚先移除外键，再依次删除刷新凭证表和会话表。未执行数据库升级或回滚，实际约束和读写待验证，S2.1 仍在进行中。

2026-12-16 **S2.1 会话和刷新凭证建表验收通过**（`35fe82e`）。本机 `expense_test` 已执行第 5 条[迁移](../../apps/api/src/database/migrations/1797391945077-CreateAuthSessionsAndRefreshTokens.ts)，新建 `auth_sessions` 和 `refresh_tokens`。本次只验收数据库部分。S2.1 仍在进行中，下一步是登录成功时在同一事务创建会话和首份刷新凭证，提交后再下发双 Token。

- 在 `apps/api` 使用 Node 26.13.0、`NODE_ENV=test` 和显式指定的本机测试库，运行 `node node_modules/@nestjs/cli/bin/nest.js build`、`node scripts/migration.mjs migration:run -d dist/database/data-source.js`。仅执行 1 条新迁移并提交。用 `migration:show` 确认 5/5 已执行，`migration:generate --check` 无差异。
- 查询 PostgreSQL 系统目录核对 11 个字段。两个 UUID 主键、两条外键和哈希唯一约束均生效。时间列都是 `timestamptz`，创建时间默认 `now()`，仅撤销时间和使用时间可空。`token_hash` 为 `varchar(64)`，数据库限制最大长度，哈希生成由后续登录逻辑负责。
- 运行 `node node_modules/vitest/vitest.mjs run --config ./vitest.config.integration.ts`，[新增连库测试](../../apps/api/test/auth-session.integration-spec.ts)单跑 20/20，全量集成 94/94。通过应用数据源验证关联读写、多会话、多凭证、主键更新级联和删除保护。重复主键或哈希、错误外键、9 个必填列写空、哈希超长分别按预期返回 `23505`、`23503`、`23502`、`22001`。在独立 schema 升级、回滚、再升级均保留员工。
- 测试后两张新表均为 0 行，临时 schema 已清理。原有员工 50 人、部门 4 个、报销类型 1 个、报销单及明细均 0 行，数量与迁移前一致。API 单测 128/128、类型检查、oxlint 和相关文件 Prettier 检查通过。双 Token 签发和登录事务失败回滚尚未实现或验证。

2026-12-16 **S2.1 双 Token 登录草稿初审未通过**。本次检查[登录服务](../../apps/api/src/modules/auth/auth.service.ts)及相关调用方，未改业务代码。

- 在 `apps/api` 运行 `tsc --noEmit --incremental false -p tsconfig.json`、`oxlint --type-aware` 和 `prettier --check`。返回对象缺两处逗号，类型检查、格式检查、认证模块单测和登录与守卫接口测试均受阻。oxlint 还检出刷新凭证写入未等待。
- 仅在内存补逗号后复查，Nest 无法注入会话实体。TypeScript 还检出用途变量未定义、哈希输入为 Promise、从插入结果读取实体字段，以及旧测试对构造参数和返回类型的假设不再成立。会话到期时间被拼成字符串，刷新凭证缺少必填的到期时间，两次签发未区分用途和有效期。使用模拟的服务成功结果调用 Controller 和响应拦截器，刷新凭证字段进入响应体，未设置 Cookie。
- 运行 `node node_modules/vitest/vitest.mjs run test/unit/auth-guard.spec.ts`，17 项通过，[新增 4 项](../../apps/api/test/unit/auth-guard.spec.ts)失败。签名有效时，刷新用途或分别缺少用途、会话标识、凭证唯一标识，均获放行。该测试文件的 oxlint 和 Prettier 通过。真实登录、事务失败回滚和浏览器 Cookie 尚未验证，留在 S2.1。

2026-12-16 **S2.1 登录服务第二次复查未通过**。实体注入、插入结果误用、两次签发等待和返回对象语法已修正。更新登录测试的数据源、返回类型和模拟写入，增加签发失败回滚与刷新凭证交付检查，未改业务代码。

- 在 `apps/api` 运行 `tsc --noEmit --incremental false -p tsconfig.json`，剩余两处未定义的 `access`。登录服务的 Prettier 检查通过，oxlint 报刷新凭证写入未等待、会话插入结果未使用。当前时间算式折合 5.4 天，会话要求 30 天。刷新凭证写入缺少到期时间，返回值也未区分两种期限。
- 用 Node 26.13.0 运行 Vitest。认证模块与守卫单测 19/23，原有 4 项用途和必填字段检查仍失败。用 `vitest.config.e2e.ts` 跑登录和守卫接口测试 13/16，两名员工正确登录均返回 500，模拟签发异常的用例也未到达签发调用。
- 用 `vitest.config.integration.ts` 在本机 `expense_test` 运行 `auth-service.integration-spec.ts` 和 `auth.integration-spec.ts`，5/8 通过。三类登录拒绝均通过。正确登录与模拟签发失败均提前遇到未定义变量，无法验收事务回滚。模拟成功结果的 HTTP 测试确认刷新凭证进入响应体。仅在内存副本用临时密钥和模拟事务核对建议的时间、双凭证签发、哈希和写入错误传递，未验证修正后的真实连库登录和浏览器行为。

2026-12-16 **S2.1 双 Token 登录修正后自动检查通过**。以 `ff1635e` 中的草稿为对照。会话最长 30 天，首份刷新凭证有效 7 天，访问凭证按配置最多 15 分钟。两份凭证分别签名。启动 API 需配置与 `JWT_SECRET` 不同的 `JWT_REFRESH_SECRET`，两者各至少 32 字节。

- 在 `apps/api` 用 Node 26.13.0 运行 `node node_modules/vitest/vitest.mjs run`，单测 139/139。追加 `--config ./vitest.config.e2e.ts`，接口 104/104。原先失败的 4 项守卫检查均通过，三类登录失败仍统一返回 401。核对了[登录响应及 Cookie](../../apps/api/test/auth.e2e-spec.ts)与 [OpenAPI](../../apps/api/src/modules/auth/auth.openapi.ts)，重新生成 Web 类型。
- 追加 `--config ./vitest.config.integration.ts`，仅连本机 `expense_test`，集成 96/96。核对两种凭证的用途、有效期、刷新凭证哈希和双账号草稿隔离。[登录事务测试](../../apps/api/test/auth-service.integration-spec.ts)分别让签发和第二次插入失败，两次均未留下会话和刷新凭证。
- [开发代理测试](../../apps/web/test/login-proxy.spec.ts)首次复现了 `Host` 被改成 API 端口、`Origin` 仍为页面端口的问题。[Vite 代理](../../apps/web/vite.config.ts)保留原始 `Host` 后，同源和跨来源请求头均符合预期。在 `apps/web` 运行 `node node_modules/vitest/vitest.mjs run`，59/59 通过。
- 两端类型检查、oxlint、相关源码 Prettier 检查、Nest 和 Vite 构建通过。Vite 提示一个压缩后的 JS 文件为 523.22 kB，超过 500 kB 提示线。已验证 HTTP 响应头，尚未在真实浏览器中确认登录后 Cookie 的保存与属性。刷新页面后恢复登录、凭证轮换和退出清除 Cookie 留待后续步骤。

2026-12-16 **S2.1 登录代码注释复核**。对比本次补注释前后的 5 个 API 文件，移除注释后的源码和 TypeScript 转译出的 JavaScript 均一致。在 `apps/api` 运行 `tsc --noEmit --incremental false -p tsconfig.json`、`oxlint --type-aware`、`prettier --check` 通过。用 Vitest 复跑认证模块、守卫和 JWT 配置单测，54/54 通过。本次未重跑接口、连库和浏览器验证。

2026-12-16 **S2.1 提交前复测**（`c7b0ded`、`d449352`、`e12e42a`）。pnpm 子进程最初使用 Node 20.11.1，缺少 `styleText`。临时指定项目版本 26.13.0 后，`pnpm test` 通过 API 单测 139/139、Web 测试 59/59，`pnpm --filter @xinghe/api run test:e2e` 通过 104/104。在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --config ./vitest.config.integration.ts`，本机 `expense_test` 集成测试通过 96/96。两端类型检查、Lint 和改动源码的格式检查均通过。浏览器保存 Cookie 的行为仍待确认，保留在 S2.1。

2026-12-16 **S2.1 Chrome 登录后 Cookie 验收通过**。按作者委托，在独立的 Google Chrome 159 无头窗口中打开本机 Vite 登录页，用 `expense_test` 临时员工提交表单。登录和报销单列表均返回 200，页面显示「API 已连接」。

- 通过 Chrome DevTools 协议检查浏览器存储。登录前无刷新凭证，登录后仅保存一份 `refresh_token`，限当前主机 `localhost`，路径为 `/api/v1/auth`，启用 `HttpOnly`、`SameSite=Strict`。本机 HTTP 下 `Secure` 关闭，生产 HTTPS 未验证。
- 响应体的 `data` 仅含 15 分钟的访问凭证。刷新凭证有效期 7 天，哈希和到期时间与数据库一致，浏览器记录的到期时间与凭证相差不到 1 秒。切到匹配路径后页面脚本仍读不到该 Cookie，实际报销单列表请求也没有携带它。
- 刷新页面后同一份 Cookie 仍在，页面回到登录页。自动恢复登录留到 S3.1。验收后已清理临时员工、会话和刷新凭证，员工仍为 50 人，两张认证表均为 0 行。

2026-12-16 **S2.1 登录配置注释复核**。核对了 `validateEnvironment` 通过 `readJwtConfig` 提供刷新凭证签名密钥的路径。用 TypeScript 去掉注释后，登录服务改动前后的编译结果一致。在 `apps/api` 用 Vitest 运行 `jwt-config`、`auth-module` 和 `auth-guard` 单测，54/54 通过。仅改注释，未重跑接口、连库和浏览器验证。

### S2.2 刷新

2026-12-16 **验收通过**。员工可用浏览器保存的 Cookie 续期。每次成功后旧凭证失效，沿用原会话，不能延长登录时确定的 30 天期限。

- [刷新服务](../../apps/api/src/modules/auth/auth.service.ts)分别核对员工、会话和刷新凭证的编号。取得会话写锁后再检查时间和状态。条件更新只接受未使用、未到期且哈希匹配的旧记录。标记已用和保存新哈希共用一个事务。[控制器](../../apps/api/src/modules/auth/auth.controller.ts)在事务成功后才替换 Cookie，响应体只交付访问凭证。
- [连库测试](../../apps/api/test/auth-service.integration-spec.ts)确认同一凭证同时续期只有一次成功。会话已撤销、员工停用、凭证已用、过期、编号或哈希不匹配均拒绝续期。模拟新凭证插入失败，旧凭证仍可重试。会话剩 5 分钟时两份凭证和 Cookie 都在会话截止时到期。[草稿归属测试](../../apps/api/test/expense-report-ownership.integration-spec.ts)验证连续续期后仍只返回本人草稿，重用旧 Cookie 返回 401 且不覆盖新 Cookie。
- 用独立 Chrome 无头窗口访问本机临时测试页，登录及两次无请求体的续期都返回 200，三份访问凭证互不相同。页面脚本读不到刷新 Cookie。数据库仅一条会话，三份刷新凭证中两份已用。测试后清理临时浏览器配置和测试空间。未验证生产 HTTPS，页面自动恢复登录留到 S3.1。
- Node 26.13.0 下在两端运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，API 单测 139/139，Web 59/59。API 指定 `vitest.config.e2e.ts` 通过 110/110，指定 `vitest.config.integration.ts` 仅连接本机 `expense_test` 通过 111/111。两端类型、oxlint、改动源码格式和构建通过。Vite 仍提示一个 523.22 kB 的 JS 文件超过 500 kB。按[接口契约](../../apps/api/src/modules/auth/auth.openapi.ts)从临时 API 运行两次 openapi-typescript，[Web 类型](../../apps/web/src/generated/openapi.ts)一致。

<details>
<summary>刷新接口修正前的评审记录</summary>

2026-12-16 **刷新接口草稿初审未通过**。在 `apps/api` 用 Node 26.13.0 检查。仅补充测试，未改后端实现。沙箱内监听端口和连接测试库被拒，获准后重跑，以下为重跑结果。

- `tsc --noEmit --incremental false -p tsconfig.json` 未通过，[服务](../../apps/api/src/modules/auth/auth.service.ts)读取了不存在的 `Date.tim`。oxlint 提示 `sub`、`jti` 未使用。两个测试文件的 oxlint 和 Prettier 检查通过。
- `vitest run --config ./vitest.config.e2e.ts test/auth.e2e-spec.ts test/auth-guard.e2e-spec.ts` 通过 19/22。新增的 [3 条刷新接口测试](../../apps/api/test/auth.e2e-spec.ts)均失败。无请求体时，带 Cookie 和不带 Cookie 都返回 400。模拟 Service 成功时，仅从 JSON 提交凭证也能进入服务，返回 200 并把新刷新凭证写进了响应体。
- `vitest run --config ./vitest.config.integration.ts test/auth-service.integration-spec.ts` 仅连接本机 `expense_test`，通过 6/10。新增的 [4 条服务测试](../../apps/api/test/auth-service.integration-spec.ts)均失败。有效会话被当成过期，两个并发调用均返回 401。过期会话读取未加载的员工时报错，查不到会话时直接解构空结果也报错。
- 对照[续期设计](#轮换退出和并发)，还缺少会话加锁、锁内复核凭证和员工、标记旧凭证已用、保存新哈希及按会话截止时间限制签发。正常续期在时间判断处中断，尚未验证成功后的轮换、并发互斥、失败回滚和浏览器行为。保留在 S2.2。

2026-12-16 **Cookie 读取和过期判断复验通过，S2.2 仍在进行中**。在 `apps/api` 用 Node 26.13.0 复跑上面的类型检查、接口和连库测试。类型检查通过。oxlint 仍提示未使用的 `RefreshDto`、`refreshSchema`、`sub` 和 `jti`。

- [接口和守卫测试](../../apps/api/test/auth.e2e-spec.ts)通过 23/23。上次失败的 3 项均通过。模拟 Service 成功时，只带 Cookie 即可续期，响应体只交付访问凭证。缺少 Cookie 或仅在 JSON 中传凭证均返回 401。新增 1 项使用真实验签，确认过期的刷新凭证触发 `TokenExpiredError`，返回 401 且不覆盖 Cookie。
- 本机 `expense_test` 的[登录与刷新服务测试](../../apps/api/test/auth-service.integration-spec.ts)通过 7/10。会话过期时已返回 401。正常续期和并发续期在读取 `employee.id` 时抛出异常，当前查询没有加载员工关联。查不到会话时解构 `sessionData[0]` 仍报错。尚未验证轮换成功、并发互斥、失败回滚及浏览器续期。

2026-12-16 **会话判空复验通过，员工关联和凭证轮换未通过**。在 `apps/api` 用 Node 26.13.0 复跑上述检查。工作区的 [AuthService](../../apps/api/src/modules/auth/auth.service.ts) 在第 138 行把员工实体类传给了 `relations`，类型检查报 TS2559。oxlint 提示 `sub`、`jti` 未使用，相关文件格式检查通过。

- 接口和守卫测试 23/23 通过，刷新成功场景模拟了 Service。新增会话已撤销、员工被停用和旧凭证已使用三项[连库测试](../../apps/api/test/auth-service.integration-spec.ts)。本机 `expense_test` 复跑 `vitest run --config ./vitest.config.integration.ts test/auth-service.integration-spec.ts --no-fsModuleCache --no-cache`，工作区代码通过 9/13。会话不存在、已过期或已撤销均返回 401。另四项都在读取未加载的 `employee.id` 时抛出异常。
- **仅在测试进程中对照查询选项**。按关联属性加载员工后，类型错误消失，但联表查询缺少会话主键。关闭编译缓存，补选会话主键并指定员工 ID 和启用状态后，查询能执行，旧凭证的使用时间仍为空。两个并发调用都成功，停用员工和已用凭证也能续期。未改业务源码，尚未验证新凭证期限、失败回滚及浏览器续期。保留在 S2.2。

2026-12-16 **关联配置已通过类型检查，会话查询仍缺主键，S2.2 未通过**。在 `apps/api` 用 Node 26.13.0 复跑上述检查，Vitest 均关闭编译和结果缓存。类型和格式检查通过，oxlint 提示 `sub`、`jti` 未使用。接口和守卫测试 23/23 通过，成功场景模拟了刷新服务。

- [连库测试](../../apps/api/test/auth-service.integration-spec.ts)将到期时间与轮换写入分开验证，增加哈希不匹配场景。本机 `expense_test` 运行工作区代码通过 6/15。9 条刷新用例均在[会话查询](../../apps/api/src/modules/auth/auth.service.ts)报 `column distinctAlias.AuthSessionEntity_id does not exist`。已选员工主键，未选会话主键。
- **测试进程内对照**。仅补选会话主键、补选主键并对会话加悲观写锁，两组均通过 10/15。停用员工、会话缺失、过期及撤销均返回 401。旧凭证的使用时间仍为空，已使用或哈希不匹配的凭证仍可续期，并发两次都成功。会话剩 5 分钟时，访问凭证仍签发 15 分钟，刷新凭证和 Cookie 到期时间仍按 7 天计算。未修改业务源码，写入失败回滚及浏览器续期待验证。

2026-12-16 **会话查询和写锁已能执行，正常续期误返 401**。在 `apps/api` 用 Node 26.13.0 复跑上述类型、oxlint、格式、接口和连库检查。静态检查通过。接口和守卫 23/23 通过，成功场景模拟了刷新服务。本机 `expense_test` 的[登录与刷新服务测试](../../apps/api/test/auth-service.integration-spec.ts)通过 12/15。

- [刷新服务](../../apps/api/src/modules/auth/auth.service.ts)把刷新凭证编号 `jti` 与会话主键比较，导致正常续期和仅剩 5 分钟的会话都被拒绝，并发调用均返回 401。登录时二者分别生成，[登录测试](../../apps/api/test/auth-service.integration-spec.ts)已核对 `jti` 对应刷新凭证记录的主键。
- 仅在测试进程中把这一处替换为会话编号与会话主键比较，复跑通过 10/15。已用凭证和哈希不匹配的用例原先因错误比较而返回 401，对照时均能续期。并发两次都成功，旧记录使用时间仍为空。会话仅剩 5 分钟时，两种凭证仍分别签发 15 分钟和 7 天。未修改业务源码，待实现锁内凭证核对、轮换写入及有效期限制后复验。写入失败回滚和浏览器续期未验证，保留在 S2.2。

</details>

2026-12-17 补齐[认证服务](../../apps/api/src/modules/auth/auth.service.ts)的中文 JSDoc，核对了辅助函数、构造函数和全部方法的参数说明。用 TypeScript 去除注释后，改动前后生成的 JavaScript 一致。API 类型检查、oxlint、Prettier 通过，Vitest 认证相关单测 54/54 通过。未重跑接口、连库和浏览器测试。

### S2.3 退出

2026-12-17 **退出接口验收通过**。首次测试时，没有 Cookie 的请求返回 401，成功响应缺少 `data`，TypeORM 拒绝了没有更新条件的操作。修正后按[退出接口约定](#三个接口)和[并发场景](#轮换退出和并发)复验。

- [退出服务](../../apps/api/src/modules/auth/auth.service.ts)用完整凭证的哈希找回会话，与刷新锁住同一行，只更新本次会话的撤销时间。[连库测试](../../apps/api/test/auth-service.integration-spec.ts)覆盖重复退出、其他设备隔离、未知凭证、过期会话、已用且过期的旧凭证、刷新与退出并发、写入失败后重试。
- [退出接口](../../apps/api/src/modules/auth/auth.controller.ts)先检查来源，撤销成功后才用相同的名称和路径下发 `Max-Age=0`。缺少 Cookie 也返回 200 和 `data: null`。[接口测试](../../apps/api/test/auth.e2e-spec.ts)核对了 OpenAPI、生产环境的 Secure 属性、跨来源拒绝和服务异常时保留 Cookie。
- 独立无头 Chrome 访问本机临时测试页，登录、刷新、退出均为 200。退出后刷新请求不再携带 Cookie，返回 401。重复退出返回 200。核对数据库已记录撤销时间，重新提交退出前的 Cookie 也返回 401。已清理临时浏览器配置和测试空间。未连接生产 HTTPS。
- Node 26.13.0 下在两端运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，API 单测 139/139、Web 59/59。API 追加 `--config ./vitest.config.e2e.ts` 通过 114/114，追加 `--config ./vitest.config.integration.ts` 仅连接本机 `expense_test` 通过 116/116。两端类型检查、oxlint、改动源码 Prettier 和构建通过。Vite 仍提示一个 523.22 kB 的 JS 文件超过 500 kB。按临时 API 的 OpenAPI 文档两次生成 [Web 类型](../../apps/web/src/generated/openapi.ts)，结果一致。

### S3.1 恢复登录

2026-12-17 **实现完成，自动化测试及本机 Chrome 验证通过。** 之前按 F5 会丢失内存中的登录，退出按钮也只清空本地状态。现在[页面入口](../../apps/web/src/main.tsx)在[路由判断](../../apps/web/src/App.tsx)前尝试一次续期。[主动退出](../../apps/web/src/layouts/AppLayout.tsx)立即停止旧业务请求并卸载缓存，等已有续期结束后再请求服务端撤销会话。

| 浏览器操作 | 结果 |
| --- | --- |
| 没有 Cookie 时打开受保护页面，再输入错误密码 | 首次续期 401 后安静显示登录页。密码错误只提示账号或密码错误，没有额外续期 |
| 直接打开本人草稿详情、按 F5、完全关闭 Chrome 后用相同配置重开详情 | 三次均恢复本人草稿和原地址的查询参数。延迟恢复响应期间只显示加载状态，没有提前显示旧草稿或登录页 |
| 恢复时模拟 503，再点重试 | 保留原地址，重试成功后显示同一张草稿 |
| 主动退出后按 F5，再登录另一名员工 | 退出后不提示过期，刷新请求不再携带原 Cookie。新员工列表不含旧草稿，打开旧地址显示「草稿不可用」 |

### S3.2 并发与失败

2026-12-17 **实现完成，自动化测试及本机 Chrome 验证通过。** [同一次登录](../../apps/web/src/auth/session.ts)共用进行中的续期，保留表单和查询缓存。空闲时不反复续期，下一次业务操作先检查到期时间。[请求层](../../apps/web/src/api/http/client.ts)只在业务模块允许且响应符合[登录守卫契约](../../apps/api/test/auth-guard.e2e-spec.ts)时重发写请求，最多一次。规则见[续期与重试](../../apps/web/src/api/README.md#续期与重试)。

| 验收场景 | 结果 |
| --- | --- |
| 顶栏和列表同时收到守卫 401 | 只调用一次刷新，两项查询各重试一次。共享续期返回 503 时可点「重试连接」，列表复用新凭证 |
| 访问凭证设置为 3 秒，填好新单后等待自然到期 | 输入保留。点保存后先续期一次，只发送一次新增请求，数据库新增一张单 |
| 双击保存，首次新增请求被守卫拒绝 | 等待续期时输入仍在，库中尚无新单。续期成功后重发一次，最终只有一张单 |
| 服务端已保存，测试进程在响应返回前断开连接 | 页面保留输入并提示先核对列表。只发一次新增请求，数据库只有一张单。代理记录的连接中断符合测试预期 |
| 编辑时续期返回 503 | 未自动回读或重发，编辑内容仍在，数据库未更新。手动重试成功，只更新原草稿 |
| 续期过程中退出，首次退出模拟 503 | 页面立即隐藏旧内容，等续期响应结束才发退出请求。F5 后仍显示「重试退出」，成功后服务端会话已撤销。标签页只保存退出待确认标记，不保存凭证 |
| 权限不足或会话已撤销 | 业务 403 提示无权操作并保持登录。会话已撤销时，刷新返回 401 后提示登录过期，没有循环请求 |

#### S3 测试与复核记录

- Node 26.13.0 下在两端运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`。Web 78/78，API 单测 139/139。另行复跑 [HTTP](../../apps/web/test/http.spec.ts) 和[登录状态](../../apps/web/test/session.spec.ts)测试 51/51，覆盖单个等待者取消、迟到的 401、第二次 401、旧响应与换人、未确认守卫拒绝时禁止重发。
- API 追加 `--config ./vitest.config.e2e.ts` 通过 115/115，追加 `--config ./vitest.config.integration.ts` 仅连接本机 `expense_test` 通过 116/116。新增守卫用例确认过期凭证不会进入草稿新增服务。未修改后端业务逻辑。
- 两端 TypeScript、oxlint、Nest 和 Vite 构建、改动源码 Prettier 检查通过。Vite 提示一个压缩后的 JS 文件为 523.90 kB，超过 500 kB 提示线。
- 独立无头 Chrome 访问 Vite 预览的 Web 构建，代理接入真实 Nest API 和本机 `expense_test` 临时空间。用两名临时员工操作页面，核对请求次数、响应和库内记录。仅在测试进程模拟延迟、守卫拒绝、403、503 和断连。首轮自动填表第二次登录仍返回 401，改用全选后逐键输入并核对提交内容是否匹配，复跑通过。测试空间和独立浏览器配置已清理。
- 同一页面内验证了并发和换人，未验证生产 HTTPS 或多标签页同时切换账号。不同标签页共用 Cookie，另一页换人后重试旧页退出，可能退出当前 Cookie 对应的登录。

2026-12-17 **作者确认 S3 验收通过**，涵盖 S3.1 恢复登录和 S3.2 并发与失败。进入 [S4.1 首次改密设计](#s41-首次改密设计)。

### S4.1 数据设计评审

2026-12-17 作者提出在员工表增加布尔字段 `isFirstLoginCHangePwd`，默认 `false`，改密后更新，并考虑逐条更新 50 名演示员工。

- 建议用 `hasChangedInitialPassword` 表示「员工是否已更换初始密码」。管理员设置初始密码、员工登录后直接退出或改密失败时都保持 `false`。员工改密成功时，新密码哈希和 `true` 一起写入，失败一起回滚。
- 若 50 名演示员工都需要改密，迁移[新增列时](https://www.postgresql.org/docs/18/ddl-alter.html#DDL-ALTER-ADDING-A-COLUMN)直接设为非空、默认 `false`，已有行就能读到该值，无需逐条更新。[员工初始化脚本](../../apps/api/src/database/seed-employees.ts#L15)会跳过身份匹配的已有员工，重跑应保留他们的密码和改密状态。
- 初稿评审时未执行迁移或连库测试。字段名和已有员工的初始状态见[设计验收](#s41-设计验收)。

### S4.1 登录与续期响应评审

2026-12-17 作者采用字段名 `hasChangedInitialPassword`。登录和续期返回相同结构，页面在首次登录和 F5 后都能判断是否需要改密。此部分设计可行。

- 对照[接口文档定义](../../apps/api/src/modules/auth/auth.openapi.ts)、[前端响应校验](../../apps/web/src/api/auth/index.ts)和[登录状态](../../apps/web/src/auth/session.ts)，当前仍按字符串处理。实现时需同步更新 OpenAPI 和生成类型，覆盖登录、页面恢复和使用中的自动续期。
- [全局守卫](../../apps/api/src/modules/auth/auth.guard.ts)目前未检查改密状态。下一项需说明如何限制待改密员工直接读写草稿，同时允许本人改密。S4.1 仍在设计中，尚未改动接口或运行功能测试。

### S4.1 登录守卫设计评审

2026-12-17 在守卫查员工状态能拦住直接请求草稿的操作，每次受保护请求会增加一次数据库查询。若遇到 `false` 就一律拒绝，员工提交初始密码修改时也会被拦住。

- 本人改密仍需确认登录身份。[现有守卫](../../apps/api/src/modules/auth/auth.guard.ts#L35)遇到 `@Public()` 会直接放行，跳过验签和员工 ID 提取。
- 对照[前端重试规则](../../apps/web/src/api/README.md#L15)，查询收到 401 可能触发续期，403 保留登录。
- 后续推演两台设备先后登录的情况。一台改密后，另一台用旧凭证查到的员工状态也变成了 `true`，需明确这次旧登录的权限。仅评审设计，未修改代码或运行功能测试。

2026-12-17 作者提出给改密方法加 `@SkipPasswordCheck()`，仅跳过「必须已更换初始密码」这一项。该设计可行。对照[守卫写入员工 ID 的位置](../../apps/api/src/modules/auth/auth.guard.ts#L60)，改密请求也必须完成这一步。未带凭证或凭证无效时仍拒绝改密。待改密员工持有效凭证时，可进入本人的改密流程，不能读写草稿。以上为设计推演，尚未实现或实测。

2026-12-17 作者选择 [HTTP 403](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.4) 表示身份已确认但当前操作被拒绝，前端按业务码区分待改密和权限不足。该判断通过设计评审。[后端异常过滤器](../../apps/api/src/common/filters/error-response.filter.ts#L26)和[前端错误处理](../../apps/web/src/api/http/errors.ts)均支持整数业务码，[请求层](../../apps/web/src/api/http/client.ts#L131)收到 403 不会触发续期。本次仅核对现有代码，待改密专用业务码和页面跳转尚未实现或实测。

### S4.1 改密接口设计评审

2026-12-17 **初稿中的会话风险。** 电脑和手机都用初始密码登录。电脑改密后，手机的旧 Access Token 可能还没过期。[现有守卫](../../apps/api/src/modules/auth/auth.guard.ts#L57)只验证凭证，若只加员工状态检查，两台设备查到的改密状态都会变为 `true`。即使已撤销手机会话，[续期服务](../../apps/api/src/modules/auth/auth.service.ts#L106)能拒绝手机续期，业务接口仍可能放行旧凭证。

- **请求。** 由守卫用 Access Token 确定员工身份，请求体传当前密码和新密码，建议确认密码只在页面核对。按[现有 Cookie 路径](../../apps/api/src/modules/auth/auth.controller.ts#L32)，浏览器会在符合条件的认证请求中自动携带刷新凭证。作者已明确改密不依赖该凭证。参考 [OWASP 改密建议](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#change-password-feature)。
- **密码。** 本项目按作者指定的 8～32 位且四类字符齐全验收。与 [NIST 单因素密码规则](https://pages.nist.gov/800-63-4/sp800-63b.html#passwordver)存在差异，后者要求至少 15 个字符，禁止强制混合字符种类，建议至少允许 64 个字符的上限。
- **验收场景。** 电脑改密成功后继续使用，按 F5 仍能恢复。电脑和手机改密前的凭证都不能再访问业务或续期。检查后端如何识别旧会话，以及当前设备如何接收新凭证。[前端普通续期](../../apps/web/src/auth/session.ts#L39)遇到会话 ID 改变会结束登录。参考 [OWASP 会话更新建议](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#renew-the-session-id-after-any-privilege-level-change)。

本次仅核对代码并推演两台设备的行为，未改动认证实现或运行功能测试。

#### 改密后更换会话

2026-12-17 作者提出给当前设备新建会话并换发两份凭证，守卫按 `sessionId` 查库，拒绝已撤销的会话并返回 [401](https://www.rfc-editor.org/rfc/rfc6750.html#section-3.1)。这部分设计可行。建议同时核对会话存在、未到期、归属与 `sub` 一致及员工仍启用。可一次查询取得会话和员工状态。改密接口也要经过这些检查。

| 设备 | 改密提交后应有的行为 |
| --- | --- |
| 电脑发起改密 | 旧会话 S001 撤销，新会话 S003 生效。建议沿用登录成功的响应结构和 Cookie 设置方式。前端显式开始新会话，[普通续期](../../apps/web/src/auth/session.ts#L39)仍拒绝意外变化的会话 ID |
| 手机仍停在旧页面 | S002 已撤销。下次查询草稿时，旧访问凭证被拒绝。按[现有请求规则](../../apps/web/src/api/http/client.ts#L131)尝试续期也会收到 401，页面回到登录页。空闲页面没有实时退出通知 |

#### 首次改密的事务与行锁

2026-12-17 作者提出锁定同一名员工的记录，拿到锁后重新验证原密码，并询问会话是否也需要加锁。电脑 S001 和手机 S002 对应同一名员工，分别锁各自的会话无法让两次改密排队。

| 事务中的顺序（评审建议） | 目的 |
| --- | --- |
| 先锁该员工，再锁发起请求的当前会话 | 员工行让两次改密排队。会话行用来和[续期](../../apps/api/src/modules/auth/auth.service.ts#L106)、[退出](../../apps/api/src/modules/auth/auth.service.ts#L235)协调，避免检查后会话又被撤销 |
| 拿到锁后按最新数据核对 | 员工仍启用，会话属于本人、未过期且未撤销，仍处于首次改密状态。用最新密码哈希校验原密码。刷新凭证是否已轮换不影响改密 |
| 更新密码哈希和改密状态，撤销该员工全部未撤销的旧会话 | 批量更新会自动锁住被修改的行，无需逐条预先加锁。先撤销旧会话，再创建新会话 |
| 创建 S003，签发两份凭证，保存新刷新凭证的哈希 | 签发、写入或提交失败时，本次数据库变更一起回滚。只有提交成功后才返回访问凭证、设置 Cookie |

若电脑先提交，手机拿到锁后发现 S002 已撤销，返回 401，不能覆盖密码或撤销 S003。若电脑事务回滚，手机重新核对全部条件后才可继续。参考 [PostgreSQL 行锁及加锁顺序](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS)。

#### 旧密码登录与改密并发

2026-12-17 作者讲清了选锁理由，**登录与改密并发的设计评审通过**。登录只读取员工信息，写入的是会话和刷新凭证。两台设备可以同时持有同一员工行的悲观读锁 `pessimistic_read`。若登录也用悲观写锁 `pessimistic_write`，同一员工的登录请求就得排队。改密要更新该员工行，使用悲观写锁。锁保持到事务结束。参考 [PostgreSQL 行锁冲突表](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS)。

| 谁先拿到员工行锁 | 按 PostgreSQL 默认的[读已提交](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED)推演，两边正常完成时的结果 |
| --- | --- |
| 登录 | 旧密码可以通过验证并创建会话。登录事务提交后，改密事务拿到员工锁，随后撤销旧会话时也会撤销这次登录 |
| 改密 | 登录等改密提交后读到新密码哈希，旧密码验证失败，返回 401，不创建会话 |

用项目安装的 TypeORM 在内存中按相同查询条件和字段生成 PostgreSQL 查询，断言读锁生成 `FOR SHARE`、写锁生成 `FOR UPDATE`，两项通过。仅评审设计，未改动登录代码。当前进程未提供 `TEST_DATABASE_URL`，未做双连接并发实测。

#### 跨设备改密与续期

2026-12-17 作者对两种顺序的判断正确。电脑用 S001 改密，手机用 S002 续期。以电脑改密事务成功提交为界。

| 谁先完成 | 手机端的结果 |
| --- | --- |
| 手机先续期 | 续期可以返回 200，但[新签发的两份凭证](../../apps/api/src/modules/auth/auth.service.ts#L196)仍属于 S002。电脑改密提交后，S002 已撤销。按 S4 设计，手机再发起业务请求或续期都会收到 401 |
| 电脑先改密 | 手机拿到 S002 的行锁后，[检查撤销时间](../../apps/api/src/modules/auth/auth.service.ts#L119)发现会话已撤销，续期返回 401，不签发新凭证 |

此项设计推演通过。现有续期服务已检查会话撤销状态，[登录守卫](../../apps/api/src/modules/auth/auth.guard.ts#L57)仍未查询会话。本次未改动后端或运行并发测试。

#### 同一会话改密与续期

2026-12-17 作者确认改密不要求 Refresh Token。续期先把 R1 换成 R2 时，原会话仍有效。只要访问凭证有效、锁内复核和原密码校验均通过，改密可继续。改密提交后原会话撤销，R2 也不能再续期。若改密先提交，原会话的续期请求拿到锁后返回 401，不写入 Cookie。此项设计推演通过。

联调时验证[并发响应覆盖 Cookie 的风险](https://www.rfc-editor.org/rfc/rfc6265.html#section-4.1.1)。若续期先提交、响应却晚到，旧会话的 R2 可能覆盖改密后新会话的 R3。同页建议参考[退出流程](../../apps/web/src/auth/session.ts#L127)，等已有续期结束再发改密请求，改密期间暂停发起旧会话的续期。另测多标签页共享 Cookie。本次仅评审设计，尚未实现或实测。

#### 改密失败分支评审

2026-12-17 作者提出三种输入错误返回 [400](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.1)，有效会话下重复首次改密返回 [409](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.10)。四项设计评审通过。原密码输错时，访问凭证仍可有效。按[前端请求层](../../apps/web/src/api/http/client.ts#L131)，POST 收到 401 后只有显式允许重试、满足[守卫拒绝条件](../../apps/web/src/api/http/client.ts#L39)且未续期重试过，才会触发续期。提示「原密码错误」不符合该条件。

在 `apps/web` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache test/http.spec.ts`。首次因沙箱禁止监听回环地址未执行，允许本机监听后复跑 37/37 通过，覆盖公共请求层的 POST 重试限制、字段错误和业务码。改密接口与页面尚未实现，四项场景未联调。

### S4.1 设计验收

2026-12-17 **设计评审通过，进入 [S4.2 识别与限制](#s42-识别与限制)。** 作者确定新密码长度及四类字符要求、业务码 40301 和 40302、50 名员工的初始状态和 seed 重跑规则。对照 [PRD](../PRD.md#2-角色)和[技术设计模板](templates.md#1-技术设计模板)复核了以下三条路径。

| 场景 | 页面与接口预期 | 数据预期 |
| --- | --- | --- |
| 未改密就退出再登录 | 仍进入改密页。直接读写草稿被 40301 拒绝 | 改密状态为 `false`，草稿不变 |
| 改密成功 | 当前设备继续使用，新密码可登录，旧密码登录返回 401。旧设备不能访问或续期 | 密码哈希和 `true` 一起提交，撤销旧会话，新会话生效 |
| 改密失败后重试 | 输入错误返回 400，员工修正后可再次提交。签发或写入失败返回 5xx，不下发新凭证 | 本次改密写入全部回滚，原密码和改密状态不变 |

**已核对。** 在 `apps` 和 `docs` 搜索两个业务码，记录设计前未发现占用。在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache test/unit/seed-data.spec.ts test/unit/auth-guard.spec.ts test/unit/auth-module.spec.ts test/unit/password-hash.spec.ts`，现有单测 33/33 通过。另用内存模拟仓库调用现有 `seedEmployees`，50 人匹配时零插入，缺一人只补一人，两种身份部分匹配均拒绝写入，已有记录的模拟密码哈希和改密状态不变。

**待实现和验证。** 新字段会影响从员工实体推导的演示数据类型。登录和续期返回对象后，还要同步更新 OpenAPI、Web 生成类型和当前只接收字符串的[登录调用](../../apps/web/src/api/auth/index.ts#L5)。S4.3 验证 7、8、32、33 位和分别缺少一类字符的边界。上述单测和内存推演未覆盖新迁移、真实并发、改密接口和浏览器体验。

### S4.2 员工实体评审

2026-12-17 **员工实体和演示数据的工作区改动评审通过，S4.2 继续。** [员工实体](../../apps/api/src/modules/organization/employee.entity.ts#L25)将 `hasChangedInitialPassword` 映射到 `has_changed_initial_password`，非空布尔列，默认 `false`。[演示员工](../../apps/api/src/database/seed-data.ts#L28)中手写的 2 人和批量生成的 48 人都从待改密开始。[初始化脚本](../../apps/api/src/database/seed-employees.ts#L15)跳过身份匹配的已有员工。

| 检查 | 结果 |
| --- | --- |
| `pnpm --filter @xinghe/api typecheck`、`pnpm --filter @xinghe/api lint`、5 个涉及的 TypeScript 文件执行 Prettier 检查 | 通过 |
| 在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache` | 141/141 通过，含新增的[实体列映射](../../apps/api/test/unit/employee-entity.spec.ts)及[演示员工初始状态](../../apps/api/test/unit/seed-data.spec.ts#L31)检查 |
| 离线加载 TypeORM 实体，模拟重跑 seed | 非空、默认值、列名和类型符合设计。50 人中模拟 1 人已改密，重跑零插入，密码哈希和状态不变。缺 1 人时仅补该人，状态为待改密 |
| PostgreSQL 集成 | 未验证。新迁移尚未创建，当前进程也未提供 `TEST_DATABASE_URL`。已补[默认值与非空](../../apps/api/test/organization.integration-spec.ts#L298)、[重跑和补齐员工](../../apps/api/test/organization.integration-spec.ts#L193)的断言 |

**迁移时注意。** TypeORM 生成的员工查询和插入已引用新列，旧表缺列时会失败。新迁移就绪后，核对在独立 schema 中手动建旧员工表的[组织](../../apps/api/test/organization.integration-spec.ts#L154)、[初始化](../../apps/api/test/seed.integration-spec.ts#L33)、[会话](../../apps/api/test/auth-session.integration-spec.ts#L74)、[登录服务](../../apps/api/test/auth-service.integration-spec.ts#L47)和[草稿归属](../../apps/api/test/expense-report-ownership.integration-spec.ts#L100)测试。需要读写当前实体的用例要加载新列，历史迁移本身保持不变。

2026-12-17 **提交前复测，S4.2 尚未通过。** `pnpm test` 通过 API 单测 141/141、Web 测试 78/78，`pnpm --filter @xinghe/api run test:e2e` 通过 115/115。API 类型、Lint 和改动源码格式检查通过。

在 `apps/api` 指定测试环境和本机 `expense_test`，运行 `node node_modules/vitest/vitest.mjs run --config ./vitest.config.integration.ts --no-cache --no-fsModuleCache`。117 项中 50 项通过、36 项失败、31 项跳过。上述五套测试使用的员工表缺少 `has_changed_initial_password` 列，登录服务和草稿归属测试在准备数据时中断。尚未新增或执行迁移，已有员工的状态和密码保留情况待迁移后验证。

### S4.2 首次改密状态迁移

2026-12-17 **员工字段和迁移验证通过，S4.2 继续。** 在测试环境指定本机 `expense_test`，运行 `pnpm --filter @xinghe/api run migration:generate src/database/migrations/AddEmployeeInitialPasswordStatus`。生成的[第六条迁移](../../apps/api/src/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.ts)只为员工表新增非空布尔列 `has_changed_initial_password`，默认 `false`。前五条迁移保持不变。

| 检查 | 结果 |
| --- | --- |
| [隔离测试](../../apps/api/test/organization.integration-spec.ts#L107)中升级、回滚、再次升级 | 每次均保留 50 名模拟员工的 ID 和密码哈希。回滚会删除改密列，仅在隔离空间测试 |
| 在 `apps/api` 用 `pnpm run migration:show` 确认仅一条待执行，再运行 `pnpm run migration:run` | 原有 50 人全部待改密，逐人比对 ID 和密码哈希均未变。复查 6/6 已执行，`migration:generate` 加 `--check` 确认实体与表结构一致 |
| [初始化回归](../../apps/api/test/organization.integration-spec.ts#L193) | 模拟 1 人已改密，重跑 seed 后仍为 50 人，逐人核对密码哈希和改密状态不变。缺人时仅补齐缺少的员工，新人默认待改密，身份部分匹配仍报冲突 |
| 修正上述五套测试的建表或数据准备步骤，复跑同一集成命令 | 118/118 通过，含新增的迁移用例。旧会话迁移测试按当时的员工表结构写入 |
| 在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，再加 `--config ./vitest.config.e2e.ts` 复测接口 | 单测 141/141、接口测试 115/115 通过。API 构建、类型检查、Lint 和 6 个改动源码文件的 Prettier 检查通过 |

**待实现和验证。** 登录和续期返回最新改密状态，同步 OpenAPI。守卫对待改密员工访问草稿返回 403 和业务码 40301，停用或会话失效返回 401。

### S4.2 登录和续期评审

2026-12-17 **两个接口的返回值验证通过，评审暂未通过。** 复测了工作区最新的[登录和续期接口](../../apps/api/src/modules/auth/auth.controller.ts#L68)。在本机 `expense_test` 的隔离空间中，[待改密和已改密员工](../../apps/api/test/expense-report-ownership.integration-spec.ts#L189)登录、续期都收到访问凭证和正确的布尔状态。刷新凭证仍通过 HttpOnly Cookie 下发。[只切换员工标记并保留有效会话](../../apps/api/test/auth-service.integration-spec.ts#L132)时，续期能读到新状态。

| 级别 | 位置与影响 | 验证依据 |
| --- | --- | --- |
| 必须改 | [登录首次查询](../../apps/api/src/modules/auth/auth.service.ts#L53)缺少约定的员工行悲观读锁。若改密在旧密码校验后、会话创建前完成，撤销旧会话时就会漏掉这次登录 | [双连接测试](../../apps/api/test/auth-service.integration-spec.ts#L150)在插入会话前试锁，另一个连接能立即取得共享锁，也能立即取得写锁 |
| 必须改 | [OpenAPI 成功响应](../../apps/api/src/modules/auth/auth.openapi.ts#L25)仍把 `data` 定义为字符串。登录和续期都应声明包含访问凭证和布尔改密状态的对象，两个字段均必填 | [两条契约测试](../../apps/api/test/auth.e2e-spec.ts#L91)和两条真实响应对照接口文档的测试失败 |
| 联调前必须同步 | [Web 登录和续期](../../apps/web/src/api/auth/index.ts#L5)仍只接收字符串。接口文档更新后要重新生成类型，同步调整会话处理 | 在内存中替换 HTTP 返回值，两个调用均接受旧字符串。传入新对象时，无论状态为真或假都抛出 `invalid-response` |
| 建议改 | [签发凭证](../../apps/api/src/modules/auth/auth.service.ts#L216)后又查询员工。登录和续期分别在首次查员工和关联查询时取出状态即可，避免每次多查一次 | 对照[登录选取的字段](../../apps/api/src/modules/auth/auth.service.ts#L55)和[续期关联的员工字段](../../apps/api/src/modules/auth/auth.service.ts#L113)。同步更新登录响应注释和服务返回值说明 |

**复测结果。** API 的 `typecheck`、`lint` 和 6 个相关源码文件的 Prettier 检查通过。在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，单测 141/141 通过。分别追加 `--config ./vitest.config.e2e.ts` 和 `--config ./vitest.config.integration.ts`，接口测试 113/117 通过，4 项因 OpenAPI 失败。集成测试 120/121 通过，1 项因员工行锁失败。Web 的 `auth.spec.ts` 和 `session.spec.ts` 现有测试 24/24 通过，覆盖的是原字符串响应。守卫拦截、实际改密与登录并发、浏览器跳转尚未验收。

2026-12-17 **登录行锁复测通过。** 作者在[登录首次查询](../../apps/api/src/modules/auth/auth.service.ts#L53)加入员工行读锁，登录和续期复用各自查询中的改密状态。在本机 `expense_test` 用上述集成命令筛选 [auth-service.integration-spec.ts](../../apps/api/test/auth-service.integration-spec.ts#L132) 中的改密状态和登录行锁用例，2/2 通过。插入会话前，另一连接可取得同一员工的共享锁，立即申请写锁则返回 `55P03`。这次未复测 OpenAPI，也未执行实际改密流程。

### S4.2 登录和续期契约复测

2026-12-17 **登录和续期的接口契约复测通过，S4.2 继续。** 后端评审至 `bbfd511`。[OpenAPI 成功响应](../../apps/api/src/modules/auth/auth.openapi.ts#L25)要求 `data` 只包含非空字符串 `accessToken` 和布尔值 `hasChangedInitialPassword`，两者必填。外层保留 `requestId`，刷新凭证仅通过 HttpOnly Cookie 下发。

| 操作 | 结果 |
| --- | --- |
| `pnpm --filter @xinghe/api run build` 后用本机 `expense_test` 启动临时测试 API，执行 `pnpm --filter @xinghe/web run api:generate` | 生成的[登录](../../apps/web/src/generated/openapi.ts#L1025)和[续期](../../apps/web/src/generated/openapi.ts#L1123)类型与接口一致。初次类型检查发现 Web 仍按字符串读取，已同步调整[响应校验](../../apps/web/src/api/auth/index.ts#L5)和[内存会话](../../apps/web/src/auth/session.ts#L25) |
| 复跑上节接口测试和本机专用库集成测试 | 接口 117/117、集成 121/121 通过。原有 4 项契约失败和 1 项行锁失败全部修复 |
| `pnpm test`、`pnpm typecheck`、`pnpm lint`、相关文件 Prettier 检查 | API 单测 141/141、Web 测试 83/83 通过，静态检查通过。登录、恢复和续期保留布尔状态，旧会话迟到的响应无法覆盖新会话。旧字符串响应、缺少字段和字符串形式的改密状态均被拒绝 |

**尚未验收。** 守卫对失效会话返回 401、对待改密员工访问草稿返回 403 和业务码 40301 的行为仍待验证。改密接口和浏览器跳转按 S4.3、S4.4 继续。

### S4.2 登录守卫评审

2026-12-17 **工作区评审未通过，仍在 S4.2。** [守卫](../../apps/api/src/modules/auth/auth.guard.ts#L64)已校验访问凭证的签名、用途和必填字段，但只按员工主键查改密状态。以下结果均来自本机 `expense_test` 独立空间，使用真实守卫与草稿接口。

| 必须改 | 复现及实际结果 | 预期 |
| --- | --- | --- |
| [未检查会话撤销](../../apps/api/src/modules/auth/auth.guard.ts#L66) | [已改密员工退出](../../apps/api/test/expense-report-ownership.integration-spec.ts#L223)后，核对数据库已有撤销时间。原访问凭证读取列表返回 200，新建返回 201，草稿从 1 条变成 2 条 | 两个请求都应返回 401，草稿数量不变 |
| [未核对会话有效期、归属和员工启用状态](../../apps/api/src/modules/auth/auth.guard.ts#L68) | [会话不存在、会话过期、属于其他员工、员工停用](../../apps/api/test/expense-report-ownership.integration-spec.ts#L245)四种情况下，读取列表均返回 200 | 按验签后的会话编号查会话及员工，逐项核对。任一条件不符均返回 401 |
| [待改密与登录失效走同一分支](../../apps/api/src/modules/auth/auth.guard.ts#L74) | [待改密员工读写草稿](../../apps/api/test/expense-report-ownership.integration-spec.ts#L202)都收到 HTTP 401、业务码 401，未写入。续期和退出可用 | 会话有效时返回 HTTP 403、业务码 40301，避免 [Web 触发续期](../../apps/web/src/api/http/client.ts#L131) |
| 尚无首次改密豁免 | 静态检查仅有 [匿名路由标记](../../apps/api/src/modules/auth/auth.guard.ts#L33)，使用它会跳过身份校验 | 按设计增加 `@SkipPasswordCheck()`，在会话和员工校验通过后只跳过首次改密限制。实际改密接口待 S4.3 验证 |

**时间判断。** [当前比较](../../apps/api/src/modules/auth/auth.guard.ts#L71)用到的 `exp` 是访问凭证的到期时间，验签已检查。会话是否过期还要核对数据库里的 `expiresAt`。

**测试准备与结果。** 新增查库依赖后，首次运行有 21 个单测无法装配、32 个接口测试和 35 个草稿集成测试因缺少对应数据失败。已给[离线测试](../../apps/api/test/support/http.ts)补齐数据源，为[草稿集成测试](../../apps/api/test/support/applicants.ts)插入并清理独立员工和会话。未替换守卫。API 类型、Lint、相关文件 Prettier 和 `git diff --check` 通过。在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，单测 141/141 通过。分别追加 `--config ./vitest.config.e2e.ts` 和 `--config ./vitest.config.integration.ts`，接口测试 117/117 通过，集成测试 121/127 通过。6 项失败均来自上述新增用例。已改密员工的正常草稿读写和跨员工隔离通过。

### S4.2 登录守卫复评

2026-12-17 **复评未通过，仍在 S4.2。** 上次 6 个失败场景中已修复 4 个。会话撤销、不存在、已过期或员工已停用时，普通业务请求均返回 401。退出后原凭证不能读写草稿，数据库未新增记录。

| 必须改 | 复测结果与预期 |
| --- | --- |
| [装饰器提前放行](../../apps/api/src/modules/auth/auth.guard.ts#L44) | [模拟标记方法](../../apps/api/test/unit/auth-guard.spec.ts#L62)无需访问凭证就能通过，凭证无效、会话不存在或已撤销、员工停用时也会放行。有效请求没有写入员工 ID。仅匿名路由可提前放行，改密标记只能跳过首次改密判断。目前仅[登录方法](../../apps/api/src/modules/auth/auth.controller.ts#L57)使用了该标记，登录已有匿名标记。实际改密接口还未实现 |
| [会话归属](../../apps/api/src/modules/auth/auth.guard.ts#L77) | 员工主键和会话编号分别查到记录，但没有确认它们属于同一人。[会话属于另一名员工](../../apps/api/test/expense-report-ownership.integration-spec.ts#L245)时返回 200，应为 401 |
| [改密状态分支](../../apps/api/src/modules/auth/auth.guard.ts#L87) | [待改密员工读写草稿](../../apps/api/test/expense-report-ownership.integration-spec.ts#L202)均未写入数据，但仍返回 401。有效会话应收到 HTTP 403 和业务码 40301 |
| [会话到期边界](../../apps/api/src/modules/auth/auth.guard.ts#L89) | [固定时钟测试](../../apps/api/test/unit/auth-guard.spec.ts#L103)中到期时间与当前时间相等时仍放行，应与续期一致，返回 401 |

在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，单测 141/148 通过，新增 6 个装饰器用例和 1 个到期边界用例失败。分别追加 `--config ./vitest.config.e2e.ts` 和 `--config ./vitest.config.integration.ts`，接口测试 117/117 通过，本机 `expense_test` 集成测试 125/127 通过。类型检查、相关文件 Prettier 和 `git diff --check` 通过。Lint 提示 [iat](../../apps/api/src/modules/auth/auth.guard.ts#L82) 未使用。

### S4.2 登录守卫第三次评审

2026-12-17 **评审未通过，仍在 S4.2。** [守卫](../../apps/api/src/modules/auth/auth.guard.ts#L46)现在仅对匿名路由提前放行，首次改密标记只参与改密判断，会话的到期边界已改为小于等于。登录已有匿名标记，[额外的改密标记](../../apps/api/src/modules/auth/auth.controller.ts#L57)应移除，留给后续修改密码方法。

- **编译失败。** [第 95 行](../../apps/api/src/modules/auth/auth.guard.ts#L95)的 `HttpCode.401` 无法解析，`HttpErrorByCode` 是异常类映射。复核了[统一错误过滤器](../../apps/api/src/common/filters/error-response.filter.ts#L27)，向 `ForbiddenException` 传入含整数业务码 40301 和提示的对象，可保留 HTTP 403 和业务码 40301。
- **会话归属仍未校验。** [查询](../../apps/api/src/modules/auth/auth.guard.ts#L79)仅按会话编号筛选。TypeORM 生成的 SQL 未选择员工主键。[拒绝条件](../../apps/api/src/modules/auth/auth.guard.ts#L88)又将归属相同作为拒绝理由。应同时按会话编号和员工主键查询，移除这条相等即拒绝的判断；或取出员工主键，归属不同时返回 401。
- **原始工作区验证。** `pnpm --filter @xinghe/api run typecheck`、Lint 和 Prettier 都在第 95 行报语法错误，`git diff --check` 通过。沿用上节 Vitest 单测命令，118 项通过，守卫和认证模块两套测试无法加载。用集成配置运行 `test/expense-report-ownership.integration-spec.ts`，13 项均因编译失败未执行。
- **单独排查。** 仅在 Vitest 内存转换时将第 95 行替换为抛错占位，未修改后端源码，未验证待改密响应。选跑守卫单测 6/8 通过，模拟仓库返回完整会话时，两项合法请求被错误拒绝。本机 `expense_test` 隔离空间选跑 5/6 通过，会话归属不符仍返回 200。此项排查不计入验收。

### S4.2 登录守卫第四次评审

2026-12-17 **仍有一处必须修改。** 工作区已修复编译错误，改为抛出带 40301 的 `ForbiddenException`，会话归属比较方向也已纠正。但[会话查询](../../apps/api/src/modules/auth/auth.guard.ts#L82)仅选择到期时间和撤销时间。[归属判断](../../apps/api/src/modules/auth/auth.guard.ts#L89)读取的员工主键为 `undefined`，有效会话也被拒绝，待改密请求提前返回 401。保留当前比较时需要在会话查询中选出 `employeeId`。

**验证。** 在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，分别追加 `--config ./vitest.config.e2e.ts` 和 `--config ./vitest.config.integration.ts` 复测接口和本机 `expense_test`。原模拟仓库返回整条记录，单测和接口测试通过时，仍有 42 项连库测试失败。已让[模拟仓库](../../apps/api/test/support/http.ts#L18)按查询字段返回数据，并补充[待改密业务请求](../../apps/api/test/unit/auth-guard.spec.ts#L62)的快速回归测试。

| 验证条件 | 单测 | 接口 | 集成 |
| --- | --- | --- | --- |
| 当前后端源码 | 146/149 | 85/117 | 85/127 |
| 仅在 Vitest 内存中给会话查询补选 `employeeId` | 149/149 | 117/117 | 127/127 |

第二行用于确认原因，未改写后端源码，暂不计入验收。API 构建、类型检查、相关文件 Prettier 和 `git diff --check` 通过。Lint 提示守卫中的 `HttpCode`、`HttpErrorByCode` 和登录控制器中的 `SkipPasswordCheck` 未使用。

### S4.2 登录守卫验证通过

2026-12-17 **工作区功能评审通过。** 已核对至 `f9a7dd5`，守卫及新增装饰器为工作区改动。[会话查询](../../apps/api/src/modules/auth/auth.guard.ts#L80)已选取 `employeeId`。本次直接运行当前源码，未做临时替换。

- [草稿接口](../../apps/api/test/expense-report-ownership.integration-spec.ts#L202)在本机 `expense_test` 验证通过。待改密员工读写均返回 403 和业务码 40301，草稿数不变，仍可续期和退出。会话不存在、过期、撤销、归属不符或员工停用时返回 401。已改密员工只能读写自己的草稿。
- [守卫单测](../../apps/api/test/unit/auth-guard.spec.ts#L75)验证 `@SkipPasswordCheck()` 仅跳过首次改密检查，仍验证身份、会话和员工状态，放行时写入员工主键。[Web 请求测试](../../apps/web/test/http.spec.ts#L347)验证 40301 不会触发续期或重发读写请求，业务码和登录状态均保留。
- 在 `apps/api` 和 `apps/web` 分别运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，单测 149/149、Web 84/84 通过。API 分别追加 `--config ./vitest.config.e2e.ts` 和 `--config ./vitest.config.integration.ts`，接口 117/117、集成 127/127 通过。两端类型检查、API 构建、Web Lint 和 `git diff --check` 通过。

2026-12-17 **提交前复测通过。** 此前提示的 3 个未使用导入和守卫换行问题均已清理。`pnpm lint`、`pnpm typecheck`、API 构建和 11 个改动文件的 Prettier 检查均通过。复跑 `pnpm test`、`pnpm --filter @xinghe/api run test:e2e` 和上述本机专用库集成测试后，新增[已退出的手机不能借用电脑会话](../../apps/api/test/unit/auth-guard.spec.ts#L103)的守卫用例，再运行 `pnpm --filter @xinghe/api run test`，API 单测 150/150 通过。四组测试合计 478/478 通过。实际改密接口和浏览器跳转分别留到 S4.3 和 S4.4 验证。

2026-12-17 **作者确认 S4.2 验收通过。** [员工迁移](#s42-首次改密状态迁移)、[登录与续期](#s42-登录和续期契约复测)及守卫的验收已完成，进入 [S4.3](#s43-修改初始密码)。

### S4.3 当前会话检查

2026-12-17 **开始第 1 步。** 在[守卫单测](../../apps/api/test/unit/auth-guard.spec.ts#L103)模拟同一名待改密员工在两台设备登录。电脑会话有效，允许进入标有 `@SkipPasswordCheck()` 的方法。手机会话已撤销，即使请求体带上电脑的会话 ID，守卫仍返回 401。

- 在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，单测 150/150 通过。`tsc --noEmit -p tsconfig.json`、`oxlint --type-aware src/ test/` 通过。Prettier 检查守卫、装饰器、认证控制器和守卫单测通过。
- 目前守卫放行时只写入员工 ID。当前会话 ID 的传递、实际改密接口、数据库回滚和并发行为尚待实现和验证。页面联调留到 S4.4。

2026-12-17 **第 1 步复核未通过。** [请求类型](../../apps/api/src/common/request-context.ts#L5)已补充会话 ID，但[守卫](../../apps/api/src/modules/auth/auth.guard.ts#L102)写入的是 `undefined`。[会话查询](../../apps/api/src/modules/auth/auth.guard.ts#L78)用 ID 筛选，返回字段中没有 ID。[已验签的会话 ID](../../apps/api/src/modules/auth/auth.guard.ts#L71)经会话归属、有效期和撤销状态核对后可以直接传递。

- 在 `apps/api` 复跑上面的单测命令，148/150 通过。[同一员工两台设备](../../apps/api/test/unit/auth-guard.spec.ts#L78)和[两名员工并发](../../apps/api/test/unit/auth-guard.spec.ts#L180)均通过守卫，但取不到当前会话 ID。类型检查、Lint 和相关文件 Prettier 通过。
- 在本机 `expense_test` 的事务临时表上用 TypeORM 对比两次查询。沿用守卫的字段选择时员工 ID 正确、会话 ID 为 `undefined`，显式选择 ID 后能正确读取。事务已回滚。单测命令追加 `--config ./vitest.config.integration.ts test/expense-report-ownership.integration-spec.ts`，报销归属集成测试 13/13 通过。当前会话传递待修复复测。

2026-12-17 **第 1 步再次复核未通过。** [守卫放行处](../../apps/api/src/modules/auth/auth.guard.ts#L102)改为读取 `sessionData.employeeId` 后，两台设备的会话 ID 都变成了同一个员工 ID，改密服务无法据此区分两次登录。应传递[验签后用于查询当前会话的 `sessionId`](../../apps/api/src/modules/auth/auth.guard.ts#L71)。

按上述命令复跑，API 单测 148/150 通过。两台设备和两名员工并发的会话 ID 断言仍失败。失效会话拦截、首次改密限制和本机 `expense_test` 报销归属集成测试（13/13）通过。类型检查、Lint、相关文件 Prettier 和 `git diff --check` 通过。仍在第 1 步，改密事务尚未验证。

2026-12-17 **第 1 步复验通过。** 已核对至 `8ed90b4` 及当前工作区。守卫[查询会话时显式选取主键](../../apps/api/src/modules/auth/auth.guard.ts#L80)，校验通过后[分别写入员工 ID 和会话 ID](../../apps/api/src/modules/auth/auth.guard.ts#L101)。同一员工的两次登录可以区分，请求体无法覆盖身份。

- 在 `apps/api` 用上述 Vitest 命令单独复跑两条失败用例，均通过。全量单测 150/150 通过。分别追加 `--config ./vitest.config.e2e.ts` 和 `--config ./vitest.config.integration.ts`，接口 117/117、集成 127/127 通过，包含报销归属、失效会话和首次改密限制。类型检查、Lint、相关文件 Prettier、`nest build` 和 `git diff --check` 通过。
- 用本次构建的守卫和本机 `expense_test` 事务临时表复验。电脑和手机的请求体互填对方会话 ID，守卫仍写入各自凭证对应的会话 ID。撤销手机会话后再次请求返回 401，未写入员工或会话身份。事务已回滚。
- 下一步是[校验密码输入](#s43-修改初始密码)。本次只验证守卫放行后的请求身份，实际改密接口、事务和并发回滚尚未验证。

### S4.3 密码输入检查

2026-12-17 **第 2 步待补全。** [改密请求体](../../apps/api/src/modules/auth/dto/change-password.dto.ts#L4)已要求原密码为非空字符串。新密码已有长度检查，还缺四类字符检查。当前要求额外提交确认密码，与[已定的两字段约定](#s41-首次改密设计)不符。确认输入留在页面。作者倾向在服务中比对新旧密码，建议先核实原密码，再判断是否相同。

- 在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache test/unit/change-password.dto.spec.ts --reporter=verbose`，[新增单测](../../apps/api/test/unit/change-password.dto.spec.ts) 9/17 通过。8 位、32 位和保留空格的合法请求均被必填确认密码拦截。额外提交确认密码却被接受。分别缺少一类字符时，错误只指向确认密码，未指向新密码。7 位和 33 位能正确定位到新密码字段。
- 复跑全部 API 单测，159/167 通过，失败均在上述 8 项。类型检查和相关文件 Prettier 通过。Lint 提示 `trimmedText` 未使用。另用项目安装的 Zod 在内存中验证对象级 `.refine()` 可以比较两项输入并将错误指向新密码。服务中的原密码验证和报错顺序尚未实测。

2026-12-17 **第 2 步复验未通过。** [当前请求体](../../apps/api/src/modules/auth/dto/change-password.dto.ts#L4)已只接收原密码和新密码。上次失败的 8 项中有 5 项通过，包含 8 位、32 位、保留首尾空格、拒绝确认密码字段和缺少大写字母。[仍缺三类校验](../../apps/api/test/unit/change-password.dto.spec.ts#L62)，分别缺少英文小写字母、数字或特殊字符的输入都被接受。

- 补充[两项输入相同](../../apps/api/test/unit/change-password.dto.spec.ts#L40)的用例并复跑上述 Vitest 命令。错误正确定位到新密码字段。改密单测 15/18 通过，全部 API 单测 165/168 通过。此次由请求体先比较两项输入，原密码正确性仍待服务验证。
- 在 `apps/api` 运行 `tsc --noEmit -p tsconfig.json` 和 `nest build` 均通过。相关文件 Prettier 通过，`oxlint --type-aware` 仍提示未使用的 `trimmedText`。直接对构建后的请求体执行 `safeParse`，用空格替代唯一一类特殊字符时也通过了校验。实际改密接口尚未接入。

2026-12-17 **第 2 步复验通过。** [改密请求体](../../apps/api/src/modules/auth/dto/change-password.dto.ts#L7)补齐英文小写字母、数字和特殊字符要求，保留两项输入的首尾空格以及新旧密码不能相同的检查。请求体只接收原密码和新密码。

- 扩充[边界测试](../../apps/api/test/unit/change-password.dto.spec.ts#L16)后，修改前有 5 项失败。补齐校验后复跑上述 Vitest 命令，改密单测 25/25、全部 API 单测 175/175 通过。含表情符号的 7、8、32、33 位输入按预期处理。中文标点和表情符号可充当特殊字符，空格和汉字不可替代。
- API 的 `tsc --noEmit -p tsconfig.json`、`oxlint --type-aware src/ test/`、`nest build`、相关文件 Prettier 和 `git diff --check` 通过。下一步在改密事务内核实原密码。实际接口、事务回滚和并发场景尚未验证。

### S4.3 改密加锁与校验

2026-12-17 **第 3 步首次评审未通过。** [改密方法](../../apps/api/src/modules/auth/auth.service.ts#L255)在同一事务中先锁员工，再锁当前会话。[并发用例](../../apps/api/test/auth-service.integration-spec.ts#L585)先让另一个连接持有会话共享锁。数据库确认改密正在等锁，此时模拟登录尝试共享锁定员工，立即收到锁冲突。加锁顺序符合设计。

| [服务层用例](../../apps/api/test/auth-service.integration-spec.ts#L475) | 本次实测 | 期望 |
| --- | --- | --- |
| 有效会话、待改密、原密码正确 | 401 | 允许改密 |
| 有效会话、原密码错误 | 401，密码和会话保持不变 | 400，原密码错误 |
| 有效会话、已完成首次改密 | 401 | 409，已经完成首次改密 |
| 会话已过期 | 返回 401 前仍执行了两次密码处理 | 在处理密码前返回 401 |

- [会话检查](../../apps/api/src/modules/auth/auth.service.ts#L271)把未过期的会话拒绝了。应复核会话归属、到期时间和非空撤销时间，再判断员工的首次改密状态。其他员工的会话和已撤销的会话虽然也返回了 401，但均被到期判断提前拒绝，修正后须复验这两条路径。
- [原密码校验](../../apps/api/src/modules/auth/auth.service.ts#L287)应沿用[登录的验证方式](../../apps/api/src/modules/auth/auth.service.ts#L63)。[哈希单测](../../apps/api/test/unit/password-hash.spec.ts)验证同一密码重复计算的哈希不同。另从[写入逻辑](../../apps/api/src/modules/auth/auth.service.ts#L300)看到新增员工、未撤销旧会话、新会话缺归属且立即到期等问题。当前有效请求在校验阶段已失败，尚未实测成功写入、换发和回滚。
- 在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，单测 175/175 通过。追加 `--config ./vitest.config.integration.ts` 在本机 `expense_test` 运行，集成 134/138 通过。新增改密用例 7/11 通过，失败均为上表四项。类型检查、Lint、构建、相关文件 Prettier 和 `git diff --check` 通过。本次未修改后端业务代码。

2026-12-17 **第 3 步校验复核未通过。** [到期和撤销检查](../../apps/api/src/modules/auth/auth.service.ts#L277)已修复。[等锁测试](../../apps/api/test/auth-service.integration-spec.ts#L585)用真实连接阻塞改密，再把应用时间推进到会话到期时刻。拿到锁后优先返回 401，符合预期。员工不存在或停用、会话不存在、过期或已撤销时，均在处理密码前返回 401。

- [原密码核对](../../apps/api/src/modules/auth/auth.service.ts#L289)使用了本次输入新生成的哈希。用项目密码工具实测，错误输入与自身生成的哈希验证通过，与员工原有哈希验证失败。应使用锁内查询的员工密码哈希，原密码错误返回 400，校验通过再生成新密码哈希。
- [锁内查询](../../apps/api/src/modules/auth/auth.service.ts#L265)已选取会话归属和改密状态，仍缺两个判断。会话不属于当前员工应返回 401，有效会话重复首次改密应返回 409。
- 复跑上述单测命令，175/175 通过。集成命令追加 `--reporter=verbose`，本机 `expense_test` 集成 134/139 通过，改密 7/12 通过。正常请求、原密码错误（直接请求和等锁两种）、已改密和会话归属不符均进入[新增员工操作](../../apps/api/src/modules/auth/auth.service.ts#L301)，触发非空约束错误 `23502`。后续会话创建和签发尚未执行。类型检查、构建、相关文件 Prettier 和 `git diff --check` 通过。Lint 提示查出的 `passwordHash` 未使用。仅补充测试和记录，未修改业务代码。

2026-12-17 **第 3 步校验再次复核未通过。** [会话归属](../../apps/api/src/modules/auth/auth.service.ts#L283)已核对，[原密码验证](../../apps/api/src/modules/auth/auth.service.ts#L293)已使用员工表中的密码哈希。仍有两项需要修正。

- [首次改密状态](../../apps/api/src/modules/auth/auth.service.ts#L285)写进了 401 条件，所有待改密员工都被提前拒绝。身份和会话有效时，已改密应单独返回 409，待改密才能继续验证原密码。[重复改密测试](../../apps/api/test/auth-service.integration-spec.ts#L541)中，原密码正确时执行到新增员工并触发非空约束错误 `23502`，原密码错误时返回 401。两种情况都应在验证原密码前结束。
- [原密码不匹配](../../apps/api/src/modules/auth/auth.service.ts#L295)应返回 400「原密码错误」。建议通过验证后再计算新密码哈希。当前有效会话下的正常改密和原密码错误（直接请求、等待会话锁两种）均因待改密状态返回 401，成功写入和换发尚未通过验证。

在 `apps/api` 复跑上述单测和本机 `expense_test` 集成命令。单测 175/175 通过，集成 135/140 通过，其中改密 8/13 通过。上轮 5 个失败用例中的会话归属用例已通过，本次新增重复改密且原密码错误的用例失败。类型检查、Lint、构建、相关文件 Prettier 和 `git diff --check` 通过。本次仅更新测试和记录。

### S4.3 改密事务复验

2026-12-17 **第 3 步通过。** 上轮失败的 5 个用例已全部通过。[改密事务](../../apps/api/src/modules/auth/auth.service.ts#L267)先锁员工，再锁本人当前会话。会话无效返回 401，有效会话重复首次改密返回 409，原密码错误返回 400 并指向原密码输入框。成功时更新原员工的密码和改密状态，撤销本人全部旧会话，再为当前设备[创建新会话并签发两份凭证](../../apps/api/src/modules/auth/auth.service.ts#L78)。

- [并发与回滚](../../apps/api/test/auth-service.integration-spec.ts#L666)通过。两台设备同时改密仅一次成功，另一台的旧会话返回 401。与旧密码登录、当前设备续期、其他设备续期并发时，改密提交后只留下新会话。模拟签发失败和刷新凭证写入失败，原密码、改密状态和两台设备的旧会话均保留。
- [多设备访问](../../apps/api/test/expense-report-ownership.integration-spec.ts#L224)通过。电脑续期后仍能改密。改密后，电脑续期前后的访问凭证及手机的访问凭证读取草稿均返回 401，两端原有的刷新凭证都不能续期。新会话可读取草稿和续期，其他员工仍能访问自己的草稿。
- 在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，单测 175/175 通过。分别追加 `--config ./vitest.config.e2e.ts` 和 `--config ./vitest.config.integration.ts`，接口测试 117/117、本机 `expense_test` 集成测试 147/147 通过。集成命令追加 `test/auth-service.integration-spec.ts test/expense-report-ownership.integration-spec.ts -t '首次改密'`，连续 3 次均通过 21/21。类型检查、Lint、构建、相关代码格式检查和 `git diff --check` 通过。

本次直接调用服务执行改密。第 4 步尚未接入 `POST /api/v1/auth/changePassword`，待验证该接口的守卫、响应、刷新凭证 Cookie 和 OpenAPI，再通过接口复验并发与回滚。

### S4.3 改密接口评审

2026-12-18 **第 4 步工作区评审未通过。** [新增接口测试](../../apps/api/test/change-password.e2e-spec.ts)保留真实路由、守卫、输入校验和响应处理，模拟守卫查库和改密服务。8 项中 5 项通过，3 项失败。

| 必须改 | 实测结果 |
| --- | --- |
| [改密方法](../../apps/api/src/modules/auth/auth.controller.ts#L115)缺少 `@SkipPasswordCheck()` | 待改密员工带有效访问凭证仍收到 403 和业务码 40301，改密服务调用 0 次。仅跳过首次改密限制，保留身份与会话校验 |
| [直接返回服务结果](../../apps/api/src/modules/auth/auth.controller.ts#L129) | 单独模拟守卫放行、服务成功时，响应正文包含刷新凭证和到期时间，未下发 Cookie。应在事务成功后写 HttpOnly Cookie，`data` 只返回访问凭证和改密状态 |
| [接口文档](../../apps/api/src/modules/auth/auth.openapi.ts)缺少改密契约 | 实际生成的 OpenAPI 未声明 Bearer 认证和 Set-Cookie，缺少 200、400、401、403、409、500 的响应结构 |

- 仅带刷新 Cookie 返回 401，请求体指定身份返回 400，跨来源请求返回 403。模拟重复改密和提交失败分别返回 409 和 500，均未改写 Cookie。建议将[缺少身份时的提示](../../apps/api/src/modules/auth/auth.controller.ts#L126)与守卫的「请重新登录」统一。
- 在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，单测 175/175 通过。追加 `--config ./vitest.config.e2e.ts` 后接口测试 122/125 通过，失败项见上表。类型检查、Lint、相关文件 Prettier 和 `git diff --check` 通过。
- 待改密请求在守卫处被拒绝，本轮未通过接口验证真实数据库事务、并发和回滚。修复后先复跑上述失败用例。

### S4.3 改密接口复评

2026-12-18 **第 4 步仍有一项必须改。** 上轮 3 个失败用例中 2 个已通过。[改密方法](../../apps/api/src/modules/auth/auth.controller.ts#L116)允许待改密员工凭有效访问凭证提交，服务成功后通过 HttpOnly Cookie 下发刷新凭证，正文只返回访问凭证和改密状态。

- **未通过。** [OpenAPI 测试](../../apps/api/test/change-password.e2e-spec.ts#L149)仍缺 Bearer 认证、Set-Cookie 和 200、400、401、403、409、500 响应结构。[文档配置](../../apps/api/src/configure-openapi.ts#L9)仅注册了刷新 Cookie，需补充访问凭证认证，并把[改密契约](../../apps/api/src/modules/auth/auth.openapi.ts#L25)挂到改密方法。另建议将[缺少身份时的 401 提示](../../apps/api/src/modules/auth/auth.controller.ts#L129)改为「请重新登录」。
- **通过。** [本机专用库接口测试](../../apps/api/test/expense-report-ownership.integration-spec.ts#L223)验证原密码错误返回 400 且可重试，改密后旧密码失效、新密码可登录，重复改密返回 409 且仍可续期。改密请求不带刷新 Cookie 也成功，两台设备的旧凭证均失效，新会话能读草稿和续期。
- 在 `apps/api` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，单测 175/175 通过。追加 `--config ./vitest.config.e2e.ts`，接口测试 124/125 通过，唯一失败项为上述 OpenAPI 契约。指定测试环境和本机 `expense_test`，追加 `--config ./vitest.config.integration.ts`，集成测试 148/148 通过。类型检查、Lint、相关文件 Prettier 和 `git diff --check` 通过。并发与回滚本轮仍由服务层测试覆盖，尚未通过改密接口复验。

### S4.3 改密接口验收

2026-12-18 **第 4 步通过。** [改密接口](../../apps/api/src/modules/auth/auth.controller.ts#L121)已接入 [OpenAPI 契约](../../apps/api/src/modules/auth/auth.openapi.ts#L98)。使用 Bearer 访问凭证，原密码和新密码均为必填的只写字段。成功时改密状态固定为 `true`，新刷新凭证通过 HttpOnly Cookie 下发。登录和续期仍允许两种改密状态。

- [接口测试](../../apps/api/test/change-password.e2e-spec.ts#L148)复验了请求字段、认证、Cookie、成功响应和错误结构。另向本机测试服务提交超大请求，确认 413 与请求编号匹配，未改写 Cookie。Zod 从文档还原正则时未保留 Unicode 标志，另用支持 Unicode 的 Ajv 校验生成的请求结构，37 组字段、长度和字符样本与后端校验结果一致。新旧密码必须不同由后端校验，文档提供文字说明。
- 临时启动本机构建的测试服务，运行两次 `pnpm --filter @xinghe/web run api:generate`，[生成类型](../../apps/web/src/generated/openapi.ts#L1239)一致。两端运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，API 单测 175/175、Web 84/84 通过。API 分别追加 `--config ./vitest.config.e2e.ts` 和 `--config ./vitest.config.integration.ts`，接口 126/126、本机 `expense_test` 集成 148/148 通过。
- 两端类型检查、Lint、构建、改动代码 Prettier 和 `git diff --check` 通过。Vite 提示一个构建文件为 524.17 kB，超过 500 kB 提示线。第 5 步待通过接口复验并发与回滚，浏览器页面联调留到 S4.4。

### S4.3 并发与回滚验收

2026-12-18 **第 5 步通过，S4.3 完成。** 在本机 `expense_test` 的独立空间启动真实接口。用两个客户端代表电脑和手机，分别保留两边的访问凭证和 Cookie。[并发测试](../../apps/api/test/change-password.integration-spec.ts#L158)通过 PostgreSQL 确认第二个请求正在等待第一个事务，再解除测试用表锁。

| 场景 | 实测结果 |
| --- | --- |
| [两台设备同时提交不同密码](../../apps/api/test/change-password.integration-spec.ts#L209) | 先拿锁的一方返回 200，另一方返回 401 且未改写 Cookie。只有成功方的新密码能登录。两端旧凭证均无法查草稿或续期，改密只留下一个有效会话，新凭证可查草稿和续期 |
| [旧密码登录、同会话续期、跨设备续期](../../apps/api/test/change-password.integration-spec.ts#L216) | 三种场景各验证两种顺序。改密先提交，另一请求返回 401。登录或续期先提交，虽可返回 200，但刚签发的旧会话凭证在改密提交后失效 |
| [电脑提交失败，手机等待改密](../../apps/api/test/change-password.integration-spec.ts#L276) | 电脑返回 500 且不改写 Cookie，手机随后返回 200，只有手机设置的新密码生效 |
| [签发、写入和提交失败](../../apps/api/test/change-password.integration-spec.ts#L292) | 模拟签发异常，在写入刷新凭证和提交事务时分别触发数据库异常。核对故障来源后确认均返回 500，无成功数据且不改写 Cookie。密码哈希、改密状态、两端会话和刷新凭证记录与操作前一致。旧密码仍可登录，两端仍能续期且读草稿返回 40301，重试改密成功 |

- 在 `apps/api` 指定测试环境和本机专用库，运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache --config ./vitest.config.integration.ts test/change-password.integration-spec.ts`，连续 3 轮均通过 11/11。去掉文件名后全量集成 159/159 通过。查询 `pg_namespace` 确认本组临时空间剩余 0 个。
- 上述 Vitest 命令不指定配置时 API 单测 175/175 通过，改用 `--config ./vitest.config.e2e.ts` 时接口测试 126/126 通过。API 类型检查、Lint、新增测试 Prettier 和 `git diff --check` 通过。尚未验证浏览器多标签页和迟到的续期响应覆盖 Cookie 的风险，留到 S4.4。

### S4.4 页面与联调

2026-12-18 **自动化验证通过。** 用 Playwright 驱动本机 Chrome，预览 Web 构建产物，通过同源代理访问真实 Nest 应用。在本机 `expense_test` 的独立空间执行迁移，创建临时员工和草稿。用独立浏览器上下文模拟不同设备，用同一上下文的两页验证共享 Cookie。13 组检查通过，结束后查询 `pg_namespace` 确认本组临时空间剩余 0 个。

| 操作 | 实测结果 |
| --- | --- |
| 待改密员工登录、刷新、直接打开草稿和费用类型页、退出重登 | [路由](../../apps/web/src/App.tsx)均先进入[改密页](../../apps/web/src/pages/ChangePasswordPage.tsx)，业务请求共 0 次 |
| 输入相同密码、不合规新密码、确认不一致、错误原密码 | 前三种不发请求，五项规则实时更新。原密码错误时保留新密码。初测发现输入框仍禁用时聚焦无效，改为恢复可编辑后聚焦，复测光标已回到原密码框 |
| 更正后改密、刷新、另一设备再操作 | 请求体只有两项密码，请求头携带当前访问凭证。成功后直接进入列表并看到原草稿，刷新仍登录。另一设备旧会话失效，旧密码无法登录，新密码登录成功 |
| 暂扣另一标签页已经处理完的续期响应，再提交改密 | 响应释放前未发改密请求。释放后仅提交一次，旧页回到登录页，新页仅有一份 HttpOnly 刷新 Cookie，可继续续期。旧页退出断网失败、另一页换人后，旧页重试退出未影响新账号 |
| 已改密员工直达草稿、刷新、访问改密页 | 详情页保留原地址和查询参数，访问改密页回到列表 |
| 模拟断网、500、提交瞬间 401、业务请求 403 | 断网和 500 保留表单且不自动重发。401 续期一次，手动重试成功。40301 回到改密页，40302 在业务页显示无权访问，两者均未触发额外续期 |
| 桌面与窄屏 | 检查 1440×900 桌面布局。初测窄屏需下滑才能提交，收紧间距后 390×844 首屏可见确认和退出按钮，320 像素宽无横向滚动。浏览器无未捕获脚本异常 |

- 在 `apps/web` 运行 `node node_modules/vitest/vitest.mjs run --no-cache --no-fsModuleCache`，110/110 通过，覆盖[密码规则](../../apps/web/test/password.spec.ts)、[请求契约](../../apps/web/test/auth.spec.ts)、[登录切换](../../apps/web/test/session.spec.ts)和[权限响应](../../apps/web/test/http.spec.ts)。`tsc -b`、`oxlint`、Vite 构建（`envDir: false`）、改动代码 Prettier 和 `git diff --check` 通过。Vite 仍提示一份 524.65 kB 的构建文件超过 500 kB。
- [跨标签页协调](../../apps/web/src/auth/cookie.ts)依赖 Web Locks 和可用的浏览器存储。未验证缺少这些能力的浏览器、手机真机或生产 HTTPS。

2026-12-18 **作者确认 S4.4 验收通过。** S4 首次改密完成，进入 [S5.1 角色与权限设计](#s51-角色与权限设计)。

### 项目 Node 版本核对

2026-12-18 直接运行 `node -v` 已是 26.13.0，但 pnpm 启动的前后端仍用 20.11.1。在[根目录配置](../../package.json)中将 `devEngines.runtime` 与 `volta.node`、`engines.node` 统一为 26.13.0。`pnpm install --frozen-lockfile --offline --ignore-scripts` 通过，`pnpm exec node -v`、`pnpm -r exec node -v` 和嵌套调用 `pnpm exec pnpm -r exec node -v` 均返回 v26.13.0。两端 `pnpm typecheck` 通过。`pnpm test` 初次受沙箱限制无法监听本机端口，放行后 API 单测 175/175、Web 110/110 通过。

2026-12-18 `pnpm dev` 启动前端成功，后端因缺少刷新凭证签名配置退出。补齐本地配置并重载后，登录页、后端接口文档和经前端代理访问的接口文档均返回 200。匿名访问 `/api/v1/health` 返回 401，符合[登录守卫约定](../../apps/api/test/auth-guard.e2e-spec.ts#L56)。本次未执行账号登录和续期。

### 演示员工登录排查

2026-12-18 开发入口（5173 → 3000）登录返回 500。11:55:05 的 PostgreSQL 日志显示登录查询缺少 `employees.has_changed_initial_password` 列，未能用请求编号关联到后端终端日志。复现时通过后端连接端口与 PostgreSQL 会话确认目标是本机 `expense_dev`。

核对本机 `expense_test` 已执行[首次改密迁移](../../apps/api/src/database/migrations/1797498204967-AddEmployeeInitialPasswordStatus.ts)。按[演示环境说明](../../README.md#用两名演示员工验收登录)使用测试模式，临时改用 5174 → 3001 端口。用 Playwright 驱动 Chrome 登录后进入改密页，刷新后仍停留在该页，退出后回到登录页。登录、续期、退出均返回 200，未提交新密码。

**开发库迁移与复验。** 迁移前已执行 4/6，员工和部门均为空。显式指定开发库，从空目录调用[迁移脚本](../../apps/api/scripts/migration.mjs)。首次检查因目录外默认 Node 20 无法加载依赖而失败。改用项目的 Node 26.13.0，执行 `migration:show`、`migration:run --transaction all` 和 `migration:show`，补齐会话、刷新凭证和首次改密状态，6/6 已执行。按作者要求开通一名本地员工，仅新增该员工和所属部门。

用独立 Chrome 会话从 `http://localhost:5173/login` 登录，成功进入改密页，刷新后仍停留在该页，退出后回到登录页。登录、续期、退出均返回 200。未提交新密码，未验证该员工改密后的业务页面。已停止临时的 5174 和 3001 服务。

### 开发库补齐演示员工

2026-12-18 按作者要求，在本机 `expense_dev` 的同一事务中调用 [seedDepartments](../../apps/api/src/database/seed-departments.ts) 和 [seedEmployees](../../apps/api/src/database/seed-employees.ts)，新增 3 个部门和 49 名员工。逐人核对[演示名单](../../apps/api/src/database/seed-data.ts)、所属部门、启用及待改密状态，49 人的初始密码校验均通过。原员工记录保持不变。提交后共 50 人，研发部 20 人、市场部 15 人、财务部 8 人、行政部 7 人。

从 5173 抽查一名新增员工，Chrome 登录后进入改密页，刷新后仍在改密页，退出后回到登录页。登录、续期、退出均返回 200。未提交新密码，其他 48 名新增员工未逐一做浏览器验证。

### S5.1 撤销管理员角色后的权限

2026-12-18 对照[角色规则](../PRD.md#2-角色)核对兼任财务和管理员的员工被撤销管理员角色后的操作。作者对三项结果的判断正确。员工仍可查询填单所需的报销类型，这项能力来自员工身份。该员工不能再维护报销类型，也始终不能查看他人的草稿。

作者选择方案 B。每次请求需要校验角色时，后端根据已验证的员工 ID 从数据库读取当前角色。角色变更提交后，下一次权限检查就按新角色判断，无需重新登录或等待访问凭证过期。

按时间顺序推演，10:00 登录，10:05 撤销管理员角色并提交，10:06 使用仍有效的原凭证新增报销类型。方案 A 仅读取凭证中的旧角色，会放行这次新增。方案 B 应返回 403 和业务码 40302，数据不变，员工仍能查询填单所需的类型。

[登录守卫](../../apps/api/src/modules/auth/auth.guard.ts#L73)已查询员工和会话状态，尚未检查角色。方案 A 省去的是读取当前角色的开销。本次仅核对设计，接口行为留到 S5.2 验证。S5.1 继续设计员工与角色的关系。

### S5.1 员工与角色的关系

2026-12-18 对照[角色规则](../PRD.md#2-角色)和[员工实体](../../apps/api/src/modules/organization/employee.entity.ts)推演兼任场景。一个员工可以兼任财务和管理员，多名员工也可以同时担任财务，因此员工与角色是多对多关系。只能保存一个角色的字段无法表达兼任。

作者提出新增 `employee_roles`，每行记录一名员工的一项角色分配，`employee_id` 和 `role` 联合唯一。用赵六兼任财务和管理员的例子推演，两条记录可以共存，重复分配同一角色会违反唯一约束。按员工和角色共同定位，只删除管理员那条记录，财务角色保留。

最初讨论了用一张关联表分配固定角色、在后端代码里定义各角色功能的方案。作者随后选择[五表方案](#s51-角色与权限设计)，希望同时练习员工与角色、角色与权限两组多对多关系。原方案中防止重复分配的思路仍适用，具体字段和约束待作者设计。

2026-12-18 用 Node 在内存中核对教学示例，初始状态、只撤销赵六的管理员角色、只撤销管理员的新增权限共 3 种场景，两人各自的新增和编辑判断共 12 项通过。示例将新增和编辑分开授权，项目权限如何划分待作者设计。本次只验证示例逻辑，未建表或验证实际接口，仍在 S5.1。

### S5.1 角色表与停用范围

2026-12-18 作者提出用状态字段停用整个角色。评审时区分了角色自身的属性和两张关联表的职责。建议角色表用主键标识记录，用稳定且唯一的编码识别预设角色，名称用于展示，启用状态沿用[员工表](../../apps/api/src/modules/organization/employee.entity.ts)的 `enabled` 约定。字段与约束待作者确定。

用内存示例分别推演 100 人拥有同一角色、其中 1 人兼任财务的情况。单独撤销兼任者的角色后，仍有 99 人拥有该角色。若从初始状态停用整个角色并在权限检查时忽略它，生效人数为 0，兼任者的财务角色仍生效。若保留全部分配，重新启用后 100 人都会恢复该角色。本次未验证数据库或接口。

2026-12-18 作者确定由后端拒绝停用系统管理员角色 `ADMIN`。按[角色规则](../PRD.md#2-角色)和[登录守卫](../../apps/api/src/modules/auth/auth.guard.ts#L85)推演，王五和赵六都分配了该角色，但赵六账号已停用。此时若撤销王五的角色，角色仍启用，却无人能重新分配管理员角色。如何保护最后一名可用管理员待作者设计。本次只核对设计，未修改后端或验证接口。

2026-12-18 作者允许在另有可用管理员时撤销自己的管理员角色，并提出用悲观锁处理并发。确认 `ADMIN` 保有管理权限的前提下，还要结合 `employee_roles` 的分配和 `employees` 的启用状态判断撤销后是否仍有其他可用管理员。

用内存模型把每人的操作简化为「检查人数」「按检查结果撤销并提交」，枚举两人操作的 6 种先后顺序。4 种顺序中两人都先看到 2 人，随后分别删除自己的关联，最后剩 0 人。两种依次执行的顺序均剩 1 人。待作者说明两个事务共同锁哪条记录、何时重新检查人数，以及停用员工时如何遵守同一规则。仅推演设计，未连库验证并发，仍在 S5.1。

2026-12-18 对照[刷新和退出共用会话锁](../../apps/api/src/modules/auth/auth.service.ts#L117)与 PostgreSQL [行锁](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS)复核。各自锁自己的员工角色关联行仍可同时通过人数检查。评审建议所有可能减少可用管理员的操作在事务内先锁住同一条 `ADMIN` 角色记录。在[读已提交](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED)下，拿到锁后另发查询，确认变更后仍有可用管理员才能执行，持锁到事务结束。此为设计建议，尚未连库验证。

2026-12-18 作者确认撤销管理员身份与停用管理员账号需要锁住同一条 `ADMIN` 记录。两种操作都会减少可用管理员人数，角色本身保持启用。[登录守卫](../../apps/api/src/modules/auth/auth.guard.ts#L83)会拒绝已停用员工的请求。用内存模型推演仅有王五、赵六两名可用管理员时的两种执行顺序，先完成一项后，另一项均应被拒绝。未连库验证。

2026-12-18 作者选择停用时清除个人角色分配，原因是重新入职后岗位可能变化。对照[角色规则](../PRD.md#2-角色)和[草稿申请人身份](../../apps/api/src/modules/expense-reports/applicant-identity.ts)，推演原管理员按普通员工身份重新入职的场景。保留原员工 ID 和单据归属，能查询填单所需的报销类型，未经重新授权不能维护类型。本次仅核对设计，未验证接口或数据库。

2026-12-18 作者选择显式分配 `EMPLOYEE`，用同一套角色权限规则管理基础报销和额外功能，每个启用账号多一条关联。核对[演示员工初始化](../../apps/api/src/database/seed-employees.ts)，现有脚本会跳过已存在的员工。迁移时需单独检查已有启用账号是否补齐，重跑不能重复分配。新建和重新启用也要覆盖，重新启用后不应恢复旧岗位权限。仅完成设计核对，未执行迁移或接口测试。

### S5.1 权限粒度与权限表

2026-12-18 对照[报销类型的五个操作](../../apps/api/src/modules/expense-types/expense-types.controller.ts#L31)，作者指出细分权限能单独授予新增和编辑。用相同的 `id`、`code`、`name` 三列举例，查询和统一维护共占 2 行，将维护拆成新增、编辑、停用、启用后共占 5 行。每行定义一项权限，角色获得哪些权限由 `role_permissions` 记录。维护员仅用于推演，项目仍遵循[管理员维护报销类型的规则](../PRD.md#L70)。本次只讨论设计，尚未建表或验证接口。

2026-12-18 作者提出对角色和权限的组合做唯一约束。评审建议 `role_permissions` 用 `role_id` 和 `permission_id` 分别关联角色与权限的主键，两列可组成联合主键。用细分权限的 5 条关联在内存中推演，普通员工和财务均可查询，管理员和兼任管理员的财务还可新增、编辑、停用、启用。四组均符合预期。查询权限统一来自 `EMPLOYEE`。本次仅核对示例，未验证数据库约束或接口。

2026-12-18 维护员练习中，按 `(角色编号, 权限编号)` 推演。已有 `(1, 1)` 给普通员工授予查询权限，只需为维护员增加 `(4, 2)` 和 `(4, 3)` 两条关联。内存示例确认，同时拥有两个角色的员工能查询、新增和编辑，撤销维护员角色后仍能查询。编号仅用于教学。

2026-12-18 只读人员练习中，作者正确判断只需增加一条关联。角色编码 `VIEWER` 对应示例编号 5，因此记录为 `(5, 6)`。仅兼有 `EMPLOYEE` 和 `VIEWER` 的员工能查询报销类型、查看统计报表，不能导出。此角色仅用于教学。

2026-12-18 用两张关联表推演个人撤权。示例员工 1001 的角色编号为 1、4、5，按两表共有的 `role_id` 匹配，得到权限编号 1、2、3、6。在内存中仅移除 `employee_roles` 的 `(1001, 4)`，该员工保留权限 1、6，另一名维护员的权限不变。尚未连库验证。

2026-12-18 作者指出先查员工的角色，再查角色授予的权限。核对示例时补充了从编号到编码的一步，按 `role_permissions.permission_id` 匹配 `permissions.id`，读取 `permissions.code`。内存推演中，示例员工 1001 获得 4 个权限编码，排除已停用的维护员角色后只保留查询类型和查看报表。尚未验证数据库查询，仍在 S5.1。

2026-12-18 在同一组内存数据中停用维护员角色并保留关联。只查两张关联表和权限表仍得到 4 项权限。补上 `roles` 并要求 `roles.enabled = true` 后得到 2 项。受保护请求的账号状态已由[登录守卫](../../apps/api/src/modules/auth/auth.guard.ts#L73)检查。仅作教学推演，未验证数据库或接口。

### S5.1 部门主管的设置

2026-12-19 作者选择在[部门表](../../apps/api/src/modules/organization/department.entity.ts)用 `manager_id` 保存主管的员工 ID。每个部门只有一行，单个字段就能表达[每部门最多一位主管](../PRD.md#2-角色)。建议允许为空，表示暂未指定主管。

用 Node 在内存中推演空缺、指定、更换、跨部门、账号停用和员工不存在 6 种情况。仅检查员工 ID 是否存在时，跨部门和已停用的员工都能通过。待作者设计指派时的校验，以及调离或停用时如何清空原部门的主管设置。未建表或验证接口，仍在 S5.1。

2026-12-19 作者提出依次检查员工是否存在、账号是否启用、员工所属部门是否与目标部门一致。指派资格的设计通过评审。用 Node 在内存中推演 4 种情况，只有本部门的启用员工通过，其余三种均按预期原因被拒绝。继续模拟主管调离，仅更新员工的 `department_id` 会让原部门的 `manager_id` 仍指向该员工。调离和停用时的处理待设计，未连库或验证接口。

2026-12-19 作者提出调岗涉及员工表和部门表，通过部门对员工的引用判断主管身份，任一步失败则全部回滚。评审补充，按调岗前的 `department_id` 定位原部门，仅当原部门的 `manager_id` 等于该员工的 `id` 时才清空。用 Node 在内存中推演主管调离、普通员工调离和中途失败，分别确认原部门主管清空、保持不变和两表恢复原状。未验证真实数据库事务。账号停用时的处理待讨论。

2026-12-19 作者确认禁止停用最后一名可用管理员。允许停用时，在同一事务内停用员工、删除其全部角色分配，并在该员工仍是本部门主管时清空主管设置。重新启用原账号只分配 `EMPLOYEE`。用 Node 在内存中推演，拒绝停用时三张表均不变，停用非主管不影响现任主管，重新启用后草稿归属不变，管理员和主管身份均未恢复。仅核对业务规则，未验证数据库事务或接口。

2026-12-19 作者补充，停用时将该员工所有尚未撤销的会话的 `revoked_at` 设为当前时间，保留已撤销会话的原时间。评审建议与上述三张表的修改放在同一事务中。重新启用不清除撤销时间。[登录守卫](../../apps/api/src/modules/auth/auth.guard.ts#L83)和[续期服务](../../apps/api/src/modules/auth/auth.service.ts#L134)均检查会话的撤销状态，旧凭证应返回 401。

在 `apps/api` 执行 `NODE_ENV=test ./node_modules/.bin/vitest run test/unit/auth-guard.spec.ts --reporter=dot`，守卫单测 30/30 通过。当前进程未提供 `TEST_DATABASE_URL`，未运行[已撤销会话的续期集成测试](../../apps/api/test/auth-service.integration-spec.ts#L332)。停用后重新启用的完整流程留到 S6.2 验证。

### S5.1 角色编码与名称

2026-12-19 作者选择用主键做表间关联，编码识别内置角色，编码和名称各自唯一。用 Node 在内存中对比，单独限制两列可拒绝同码异名、同名异码及复用停用角色名称，联合唯一会放行这三种情况。把 `ADMIN` 改为未占用的编码仍满足唯一约束，原关联仍在，按 `ADMIN` 已查不到该角色。后端需单独执行作者提出的内置编码保护规则。仅评审设计，未建表或验证接口。

### S5.1 权限停用的影响范围

2026-12-19 作者指出新增权限记录无法创建后端功能。核对[报销类型接口](../../apps/api/src/modules/expense-types/expense-types.controller.ts#L31)和[业务规则](../PRD.md#L71)，报销类型只允许停用和重新启用，禁止删除。

用 Node 在内存中推演两个示例角色共享一项权限。只撤销 A 的授权后，兼任 A、B 的员工仍能通过 B 获得权限。将权限本身停用后，三个员工均无法使用。保留两条授权并重新启用后，三人均恢复权限。待作者确定如何保护填单所需的查询权限和分配管理员角色的权限。本次未建表或验证接口。

2026-12-19 作者选择保留权限开关，禁止管理员停用系统运行必需的权限。用 Node 在内存中推演 3 名员工中 2 人兼任管理员的情形。保持权限启用，从相同初始状态分别移除一条 `role_permissions` 关联。撤销 `EMPLOYEE` 的类型查询授权后，可查询人数从 3 降为 0。撤销 `ADMIN` 的角色分配授权后，可分配人数从 2 降为 0。待讨论哪些角色必须保留哪些授权。未验证数据库或接口。

2026-12-19 作者选择用 `permissions.is_core` 标记核心权限，并禁止删除角色必须保留的授权。用 Node 在内存中假设 `EMPLOYEE` 和 `ADMIN` 都获得同一项类型查询权限。单独移除 `ADMIN` 的重复授权，两人仍可查询。单独移除 `EMPLOYEE` 的授权，普通员工失去查询权限。两条关联读到的 `is_core` 相同，仅凭该字段无法区分这两种情况。示例只用于评审设计，未验证数据库或接口。

2026-12-19 作者确认用 `permissions.is_core` 保护权限，用 `role_permissions.is_required` 保护指定角色的必需授权，两个标记均由系统维护。用 Node 在内存中分别推演 3 次停用权限和 4 次撤销授权，7/7 符合预期。两项核心权限不能停用，两条必需授权不能撤销，拒绝时数据保持原样。允许停用示例中的新增权限、撤销管理员的新增授权或额外查询授权。仅验证设计，未建表或验证接口。仍在 S5.1，接下来确定两张关联表的键和约束，再核对初始授权清单、首位管理员与存量账号迁移方案。

### S5.1 关联表主键评审

2026-12-19 作者确认两张关联表都采用[联合主键方案](#s51-角色与权限设计)。参考 [PostgreSQL 多对多关系示例](https://www.postgresql.org/docs/18/ddl-constraints.html#DDL-CONSTRAINTS-FK)和 [TypeORM 联合主键](https://typeorm.io/docs/entity/entities/#primary-columns)。

在 `apps/api` 用 Node 和项目安装的 TypeORM 离线构建示例映射，核对两组主键列均非空、四个外键分别引用对应表的 `id`。将 `is_required` 分别设为真和假，`getId()` 返回相同的角色与权限组合。未修改实体，未连库验证重复写入或外键约束。

### S5.1 报销类型初始授权评审

2026-12-19 作者确认[报销类型的四项维护操作](../../apps/api/src/modules/expense-types/expense-types.controller.ts#L38)只授予 `ADMIN`，均允许停用和撤销。用 Node 读取上方初始授权表，分别推演初始状态和四项维护权限全部停用后的结果。普通员工、财务、管理员、兼任财务和管理员的员工各检查五项操作，40/40 符合预期。

在 `apps/web` 运行 `NODE_ENV=test ./node_modules/.bin/vitest run test/expense-report-form.spec.ts --reporter=dot`，表单单测 7/7 通过。核对[新明细校验](../../apps/api/src/modules/expense-reports/expense-reports.service.ts#L226)与[页面提示](../../apps/web/src/features/expense-reports/ExpenseReportForm.tsx#L102)，没有启用类型时无法填写新明细。未验证实际权限接口或数据库。

下一步确定首位管理员和已有员工的迁移方案。[演示员工初始化脚本](../../apps/api/src/database/seed-employees.ts)会跳过已有员工，需单独验证已有启用账号都补齐了 `EMPLOYEE`，重复执行时不重复授权，[草稿申请人](../../apps/api/src/modules/expense-reports/expense-report.entity.ts#L25)保持不变。
