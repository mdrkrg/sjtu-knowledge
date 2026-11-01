# LTI 免登进入：web 与 provisioning 侧设计

用户在 Canvas 课程内点击入口即可免登进入知识库应用。整条链路的角色分工：Canvas 是平台方（iframe 宿主、签名身份的权威来源）；WeKnora 是工具方，独自承担全部 LTI 协议逻辑；web（sjtu-knowledge）保持替代前端的定位，只新增「换票 + 课程路由 + 会话建立」的 handoff 职责；provisioning-daemon 延续课程开通与名单同步的本职，并以学工号（`sis_user_id`）为 WeKnora 账号/成员唯一身份权威确定性预建账号与成员资格（Portal 授权键为规范化 `primary_email`）。本文设计 web 与 provisioning 两侧，并在开篇收口四项关键取舍：

- 课程→租户映射取**只读直查**：web 以只读连接直接查 provisioning `grants` 表，不做同步副本。
- iframe 兼容采用 **CHIPS 分区 cookie**，配逃逸页兜底。
- 成员资格**仅校验**：未入册用户不做即席补成员，渲染失败页；web 侧不出现任何 LTI 角色语义。
- 身份解析为**确定性键查找**：`sis_user_id` 为 WeKnora 账号/成员侧唯一身份权威（Portal 授权键为 `primary_email`），launch 路径零建号、不建映射存储——决策与理由见 [ADR 0003](../adr/0003-lti-sis-identity-key.md)。

## 背景与前件事实

本设计依赖的身份事实，全部来自 Canvas 与 LTI 协议的固有行为：

1. launch 凭证中 Canvas 签名的用户标识是 `sub`——每用户一个 UUID，同一 Canvas 实例内跨课程稳定，但与任何目录数据（email、学工号）**均不可互相推导**；学工号（SIS id）只有在 Canvas 管理员配置了自定义参数注入时才会出现在 launch claim 中。
2. Canvas 自定义参数注入 `sis_user_id=$Canvas.user.sisSourceId` 将学工号送入签名 custom claim，学生与教师同一接口可得；解析语义（确定性键查找、fail-closed、launch 零建号）见 [ADR 0003](../adr/0003-lti-sis-identity-key.md)。
3. launch 成功的终点是一个**一次性短时 ticket**：单次使用、有效期约两分钟、仅携带用户标识与标准课程 context 声明（不预判租户归属），WeKnora 随即 302 浏览器至 web 的 handoff 端点。

```
Canvas iframe
  │ 点击 Course Navigation 入口
  ▼
WeKnora（Tool，LTI 协议唯一承担方）
  │ OIDC 第三方登录 → launch 验签 → 身份解析（学工号合成邮箱确定性查找，fail-closed）
  │ 签发一次性短时 ticket
  │ 302 → web /api/auth/lti/handoff?ticket=…
  ▼
web（handoff：探测 cookie → S2S 换票 → 课程路由 → 定向签发 → 建会话）
  │
  ▼
此后与密码/OIDC 登录完全同一套会话体系，业务路由零改动
```

web 侧需要消费的 WeKnora 对外交互面仅三个（只描述行为，不涉内部实现）：

1. launch 成功后 302 到 `handoff 地址?ticket=…`；
2. `POST /lti/tickets/redeem`——凭专用共享密钥（Bearer 头）S2S 换票，返回用户标识、context 声明与**默认租户**的 token 对；409 表示票据已被使用、410 表示不存在或过期；
3. 既有 `switch-tenant` 能力——凭默认租户 token 对目标租户重签，内部校验活跃成员资格。

一个协议约束决定了换票顺序：`context_id` 只能从 redeem 的**响应**里拿到，而定向重签必须先知道目标租户——因此「默认租户换票、再按课程路由结果 switch-tenant 重签」是唯一可行次序，单次往返的定向换票不成立。

## web 侧

### handoff 端点：两段式

**第一段（无 confirm 参数）——cookie 探测中转页。** 返回一个内联 JS 的轻量页面，通过两次请求 `/api/auth/lti/cookie-probe`（第一次种探测 cookie、第二次回报是否携带；探测 cookie 属性与正式会话 cookie 完全一致，含 Partitioned）判定当前上下文能否持有会话：

- 能（Chrome 等支持 CHIPS 的浏览器；Firefox 虽不支持 CHIPS，但默认自动分区第三方 cookie，效果等同）→ 立即自动继续换票，用户无感；
- 不能（Safari 等完全拒绝第三方 cookie 的浏览器）→ 展示「在完整界面打开」按钮，`window.open` 新开标签页在第一方上下文完成同一换票流程。

ticket 在本段**保持未消费**。这是逃逸路径成立的硬前提：ticket 单次使用，先烧掉再发现 cookie 被拒，新标签页将无票可换。ticket 有效期仅约两分钟，逃逸页文案需提示尽快点击；超时则引导从 Canvas 重新进入。

**第二段（confirm=1）——消费与建会话。** 依次：

1. S2S redeem 取回 `{user_id, context_id, roles, access_token, refresh_token}`（响应中 `roles` 是 JSON 数组；本侧不使用角色，仅透传记录）；
2. 课程路由（见下节）：`context_id` 命中课程 → 以默认 token 调 `switch-tenant` 重签为目标租户 token（成员资格由 WeKnora 校验，未通过即「名单未同步」失败）；`context_id` 为空（课程外入口）→ 直接以默认租户登录；
3. `createAppSession()` 建本地会话，`303` 至首页清掉 URL 中的票据，响应 `no-store`、`no-referrer`。

switch-tenant 重签顺带更新 WeKnora 侧的最近活跃租户——从课程进入自然落在该课程的工作区，与现有前端「活跃工作区」语义吻合。

失败统一 `303 /?lti_error=<code>`，展示收敛在 AuthGate（与现有 `oauth_error` 同一机制）：

| code | 场景 | 用户所见含义 |
|---|---|---|
| `lti_ticket_used` | 票据重放（409） | 链接已被使用，请从 Canvas 重新进入 |
| `lti_invalid_ticket` | 票据无效/过期（410） | 链接已过期，请从 Canvas 重新进入 |
| `lti_course_unmapped` | 课程未路由到租户 | 课程尚未开通知识空间 |
| `lti_membership_missing` | switch-tenant 成员校验未过 | 名单尚未同步，请稍后再试 |
| `lti_no_workspace` | redeem 403 账号无主工作区 | 账号尚未关联知识空间，请联系管理员 |
| `lti_provider_unavailable` | redeem/重签网络或服务故障 | 服务暂时不可用 |
| `lti_misconfigured` | 共享密钥或路由数据源缺失 | 服务配置错误（面向运维） |

WeKnora 侧 launch 另有两个不换票、由其自身页面渲染的失败态，与上表语义对齐：学工号 claim 缺失（DirectoryUID 为空）渲染「服务配置错误」（同 `lti_misconfigured` 文案，该失败率突增即 claim 链路断了）；账号未命中渲染「名单尚未同步」（同 `lti_membership_missing` 文案）。

handoff 属 GET 导航，不触发现有 CSRF 拦截（后者只管非 GET），无需特判。

### 签出态与独立入口的边界

iframe 内没有可用的独立登录：分区 cookie 建立的会话无法由邮箱/密码或 OAuth 入口恢复（后者跳回同一个 frame），而 LTI 账号是 `<sis>@users.lti.invalid` 合成账号、没有密码。因此签出态在 iframe 内只显示「本页面在 Canvas 课程中打开，请从 Canvas 课程重新进入。」，不渲染邮箱/密码表单、SSO 按钮与凭据说明；`oauth_error` 文案同样不展示（该入口在 iframe 内不可达），`lti_error` 文案保留（上表）。

同一理由去掉 LTI 会话的独立退出登录：它只结束应用会话、不结束账号来源的 Canvas 会话，退出后仍然只能从课程重新进入。账号块因此不再渲染账号菜单（它唯一的菜单项就是那个不可执行的退出），改为静态显示学号/显示名、不打印合成账号地址；工作区切换与管理按同一形态收敛（见 `WorkspaceSwitcher` 的只读分支）。

判定源：有会话时一律用会话的 `authMethod`；只有签出态没有会话可读，才用 `apps/web/src/shared/embed.ts` 的 iframe 检测兜底。新增 LTI 收敛点时不要另起第三个判定源。

入口失败：LTI handoff 失败意味着请求的课程语境没有落地，而已有会话属于另一个空间，因此有会话时渲染阻断页（「进入失败」），用户显式选择「继续使用当前知识空间」后才挂载工作区；URL 参数随即移除。OAuth 回调失败不声明语境，仍以可关闭的工作区提示条展示。

### 页面会话绑定

- **单会话**：仍采用单 cookie 会话，不承诺多入口独立会话。
- **绑定**：认证响应返回非凭据的 `session_id`，当前 document 在业务 API（含 SSE）中附带 `X-App-Session-Id`。
- **旧页请求**：服务端先验证 cookie 与有效期，再比较绑定 ID；不匹配即返回 `403 AUTH_SESSION_REPLACED`，不刷新空闲期、不清新 cookie，不接纳新语境。
- **旧页终态**：绑定页一旦发现会话已不属于自己（`AUTH_SESSION_REPLACED`），或会话已失效（撤销、空闲／绝对过期 → `AUTH_REQUIRED`／`AUTH_EXPIRED`），都整页卸载工作区、只留「重新载入」；`GET /api/auth/session` 同受绑定约束，页内无法自行改绑。未绑定的页面不受影响，首次检查仍正常落到签出态。文案与 `authMethod` 无关，不指向 Canvas。
- **新页面**：重新绑定当前 cookie 对应的会话。整页重载也是新 document，不保留旧页绑定。
- **授权**：绑定 header 不是凭据，不能代替 membership 校验；省略该 header 的请求照常通过，因此它约束的是已绑定页面的语境一致性，不是服务端强制边界。
- **覆盖**：绑定只作用于 `fetch` 与 SSE；`<a download>`、`<img src>` 等直链资源无法携带该 header，仍按 cookie 鉴权。

### 课程路由（只读直查 grants）

路由键不是数字课程 id，而是 `grants.lti_context_id`。这是 Canvas 的固有行为：launch 中 context 声明的 id 由 `opaque_identifier_for` 生成——`HMAC-SHA1("course_<数字id>", 分片加密密钥)` 的 40 位十六进制不透明串（canvas 源码 `lib/lti/messages/jwt_message.rb:132` → `lib/lti/v1p1/asset.rb`），任何部署形态下都不是数字课程 id，也无法从 course_id 推导。因此该值只能从 Canvas 侧捕获：Courses API 支持 `include[]=lti_context_id`，由 daemon 回填（见下文 daemon 侧），列上建唯一索引。

web 经 `PROVISIONING_DATABASE_URL` 建立**只读**连接，handoff 内一条按索引的查询：

```sql
SELECT tenant_id FROM grants WHERE lti_context_id = $1 AND tenant_id IS NOT NULL
```

设计要点：

- **不引入 provisioning-core 包依赖**。web 只与「lti_context_id → tenant_id」这一最小契约裸 SQL 耦合，provisioning 表结构演进对 web 的传导面收敛到单列。
- **无实质一致性窗口**：路由键回填与租户开通同处 daemon 的课程收敛流程，课程可路由的时刻不晚于租户就绪的时刻。
- 运维上为 web 建只读数据库角色，仅授予 `grants` 的 SELECT，杜绝误写。

数据源未配置但 LTI 已启用时按 `lti_misconfigured` 失败，避免把配置问题误报成「课程未开通」。

### 会话 cookie

会话 cookie 使用 `SameSite=None; Secure; Partitioned`（生产环境）：

- iframe 是第三方上下文，Lax cookie 不会被附带，LTI 进入后应用不可用——这是改动的根本原因；
- `Partitioned`（CHIPS）使 Chrome 在逐步封禁第三方 cookie 的趋势下仍能在 iframe 内建立可用会话；Firefox 以自动分区达到同类效果；Safari 等不支持的浏览器忽略该属性，回落到逃逸页路径，行为正确；
- 代价已被接受：iframe 内建立的分区会话无法在第一方标签页复用，逃逸页会重新换票（ticket 未消费，成立）；
- 清除 cookie 的路径同步携带相同属性，否则清不掉分区 jar；
- 建立会话的入口（handoff、密码/OIDC 登录、logout）撤销请求携带的全部旧会话并同时清除分区与非分区两种 jar，再写入新 cookie；请求携带多个不同会话 token 时按未登录处理，避免切换身份时旧 Cookie 与新区分 jar 并存被解析到旧身份；
- 全局影响：常规密码/OIDC 登录的会话同样变为第三方上下文可携带，Origin 校验仍是 CSRF 主防线（既有机制不变）；
- dev 保持 Lax——`SameSite=None` 无 `Secure` 会被浏览器整体拒绝，本地 http 原则上测不了 iframe（Chrome/Firefox 视 localhost 为可信、允许写入 Secure cookie，Safari 不行）；需要本地联调时以 env 覆盖。

### 环境变量

| 变量 | 语义 |
|---|---|
| `LTI_HANDOFF_SHARED_SECRET` | 与 WeKnora 侧同值的换票共享密钥；未设置即 feature 关闭（handoff 返回 404） |
| `PROVISIONING_DATABASE_URL` | grants 只读连接串 |
| `SESSION_COOKIE_SAMESITE`（可选） | 本地第三方上下文调试用覆盖 |

## provisioning-daemon 侧的增量

### 回填课程路由键

sweep 健康检查与开通流程中凡调用 Canvas 课程接口处携带 `include[]=lti_context_id`，把捕获值写入 `grants.lti_context_id`：课程开通时即完成首次回填（与租户创建同处一个收敛流程），此后每轮 sweep 顺带校正值。web 的课程路由完全依赖这一列（见上文）。

### 身份键决策

决策全文与备选项见 [ADR 0003](../adr/0003-lti-sis-identity-key.md)。daemon 侧行为要点：sweep 以合成邮箱 `<sis>@users.lti.invalid`（username = 学工号）幂等建号——`ErrUserEmailExists` 时认领既有行、从不改写邮箱——随后 `addMember`；`ensureUser` 409 触发即数据异常，走 DLQ 人工路径。

## 表盘点

web 与 provisioning 两侧零新增表：web 复用既有会话表；provisioning 侧在既有表上落 LTI 字段与 Portal LTI 适配表。WeKnora（fork）新增 `lti_registrations`、`lti_tickets`、`lti_tool_keys` 三表（见 [canvas-lti-overview.md](./canvas-lti-overview.md)）。provisioning 迁移由 `packages/provisioning-core` 拥有：`0004_lti_routing.sql`（`grants.lti_context_id` 唯一索引 + `enrollments` 键改为 `student_sis_user_id`、email 转可空展示列）、`0005_lti_tool.sql`、`0006_portal_lti_sessions.sql`；字段语义与刷新策略见 [db-schema.md](../provisioning-service/db-schema.md)；上线前无生产数据时压缩回 0000 的决策见迁移文件头与[部署指南](lti-deployment-guide.md)。

## 安全要点

- ticket 三重约束（单次、短时、兑换即清参）由 WeKnora 保障，web 只需不在日志/页面泄漏其值；重放与过期以不同错误码区分。
- 共享密钥与 WeKnora 侧成对配置；web 侧缺失即整条通道关闭，不存在匿名降级路径。
- 课程路由不扩大攻击面：context 声明存于服务端签发的 ticket 之内，浏览器只持有不透明票据串，本无从篡改；真正的风险是路由数据错配，而定向重签强制成员资格校验——错配最多让用户进入一个其本就是成员的工作区，或落入失败页，权限面始终由成员资格决定，无提权路径。「你是谁」与「你能进哪个课程」始终由两个独立环节判定。
- 运维清单：web 前置反代不得对页面输出 `X-Frame-Options: DENY`（代码库内无此头，属反代配置事项）；Canvas origin 需被允许嵌入。
