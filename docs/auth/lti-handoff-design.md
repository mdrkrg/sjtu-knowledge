# LTI 免登进入：课程路由与独立 Web 会话

- **provisioning-daemon** 按学工号预建账号、同步空间成员，并从 Canvas 课程接口 `include[]=lti_context_id` 回填 `grants.lti_context_id`。学工号缺失不猜测邮箱或另建账号。
- **provisioning-web** 仅把可信 `context_id` 映射成目标 `tenant_id`，不签发、接收或保存学生会话。
- **WeKnora** 验证身份、浏览器绑定和真实成员资格，在原生 SPA 同源完成登录。没有课程映射或成员资格，不选择默认租户。

入口选型见 [ADR 0011](../adr/0011-native-course-entry.md)，部署与验收见[部署指南](lti-deployment-guide.md)，接口见 [WeKnora 课程协议](lti-handoff-weknora-side.md)，数据字段与刷新策略见[供给 schema](../provisioning-service/db-schema.md)。

## 背景与前件事实

1. launch 凭证中 Canvas 签名的用户标识是 `sub`——每用户一个 UUID，同一 Canvas 实例内跨课程稳定，但与任何目录数据（email、学工号）**均不可互相推导**；学工号（SIS id）只有在 Canvas 管理员配置了自定义参数注入时才会出现在 launch claim 中。
2. Canvas 自定义参数注入 `sis_user_id=$Canvas.user.sisSourceId` 将学工号送入签名 custom claim，学生与教师同一接口可得；解析语义（确定性键查找、fail-closed、launch 零建号）见 [ADR 0003](../adr/0003-lti-sis-identity-key.md)。

## 为什么供给成功，入口仍可能不可用？

按以下顺序区分资源、路由和授权；三个检查不能互相替代：

1. **资源存在。** daemon 可按 `canvas:<courseId>` 找回工作区，即使名称已更改。这个 `external_id` 只用于供给与恢复，不出现在学生回跳协议里。
2. **路由已回填。** daemon 在开通和名单 sweep 读取 Canvas 课程详情时请求 `include[]=lti_context_id`。缺失的响应字段不会覆盖已有值，但首次读取缺失会留下空映射。Portal 在**自己的** provisioning 库按该列唯一索引查询；不从浏览器接收 `context_id`，也不让 WeKnora 连接该库。
3. **人员已入册。** daemon 读 enrollment 内嵌的 `user.sis_user_id`，按 `<sis>@users.lti.invalid` 预建账号并加入空间。账号停用、成员暂停或不在该空间时，即使同一学生还能进入其他课程，也不能完成本课登录。检查名单与同步记录，不手工改路由来绕过成员校验。

## 独立 Web 的会话与课程路由

以下只描述 `apps/web`：它调用 `POST /lti/tickets/redeem` 换票，用只读数据库角色查询课程映射，并建立自己的会话。这里的错误码、cookie 探测和页面绑定只适用于 Web。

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

LTI 会话不提供独立退出按钮：退出 Web 不会结束 Canvas 会话。账号块只显示学号或显示名，不显示合成账号地址；工作区入口为只读（见 `WorkspaceSwitcher` 的只读分支）。

判定源：有会话时一律用会话的 `authMethod`；只有签出态没有会话可读，才用 `apps/web/src/shared/embed.ts` 的 iframe 检测兜底。新增 LTI 收敛点时不要另起第三个判定源。

入口失败：LTI handoff 失败意味着请求的课程语境没有落地，而已有会话属于另一个空间，因此有会话时渲染阻断页（「进入失败」），用户显式选择「继续使用当前知识空间」后才挂载工作区；URL 参数随即移除。OAuth 回调失败不声明语境，仍以可关闭的工作区提示条展示。

### 页面会话绑定

- **单会话**：仍采用单 cookie 会话，不承诺多入口独立会话。
- **绑定**：认证响应返回非凭据的 `session_id`，当前 document 在业务 API（含 SSE）中附带 `App-Session-Id`。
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
- 租户已存在不等于路由已就绪：`lti_context_id` 尚未回填时不会命中。
- 运维上为 web 建只读数据库角色，仅授予 `grants` 的 SELECT，杜绝误写。

数据源未配置但 LTI 已启用时按 `lti_misconfigured` 失败，避免把配置问题误报成「课程未开通」。

### 会话 cookie

会话 cookie 使用 `SameSite=None; Secure; Partitioned`（生产环境）：

- iframe 是第三方上下文，Lax cookie 不会被附带，LTI 进入后应用不可用——这是改动的根本原因；
- `Partitioned`（CHIPS）使 Chrome 在逐步封禁第三方 cookie 的趋势下仍能在 iframe 内建立可用会话；Firefox 以自动分区达到同类效果；Safari 等不支持的浏览器忽略该属性，回落到逃逸页路径，行为正确；
- 代价已被接受：iframe 内建立的分区会话无法在第一方标签页复用，逃逸页会重新换票（ticket 未消费，成立）；
- 清除 cookie 的路径同步携带相同属性，否则清不掉分区 jar；
- 建立会话的入口（handoff、密码/OIDC 登录、logout）撤销请求携带的全部旧会话并同时清除分区与非分区两种 jar，再写入新 cookie；请求携带多个不同会话 token 时按未登录处理，避免切换身份时旧 Cookie 与新区分 jar 并存被解析到旧身份；
- 密码和 OIDC 登录使用相同的 cookie 属性；写请求通过 Origin 校验防止 CSRF；
- dev 保持 Lax——`SameSite=None` 无 `Secure` 会被浏览器整体拒绝，本地 http 原则上测不了 iframe（Chrome/Firefox 视 localhost 为可信、允许写入 Secure cookie，Safari 不行）；需要本地联调时以 env 覆盖。

### 环境变量

| 变量 | 语义 |
|---|---|
| `LTI_HANDOFF_SHARED_SECRET` | 与 WeKnora 侧同值的换票共享密钥；未设置即 feature 关闭（handoff 返回 404） |
| `PROVISIONING_DATABASE_URL` | grants 只读连接串 |
| `SESSION_COOKIE_SAMESITE`（可选） | 本地第三方上下文调试用覆盖 |

## provisioning-daemon 侧的增量

### 回填课程路由键

sweep 健康检查与开通流程中凡调用 Canvas 课程接口处携带 `include[]=lti_context_id`，把捕获值写入 `grants.lti_context_id`：课程开通时即完成首次回填（与租户创建同处一个收敛流程），此后每轮 sweep 顺带校正值。Portal 和独立 Web 都用该列路由，不用数字课程 ID 或 SIS 课程 ID 替代。

### 身份键决策

决策全文与备选项见 [ADR 0003](../adr/0003-lti-sis-identity-key.md)。daemon 侧行为要点：sweep 以合成邮箱 `<sis>@users.lti.invalid`（username = 学工号）幂等建号——`ErrUserEmailExists` 时认领既有行、从不改写邮箱——随后 `addMember`；`ensureUser` 409 触发即数据异常，走 DLQ 人工路径。

## 表盘点

Portal 使用 `grants.lti_context_id` 的唯一索引查目标租户；不保存学生会话。独立 Web 自行维护应用会话。供给库迁移由 `packages/provisioning-core` 拥有，字段与刷新策略见[供给 schema](../provisioning-service/db-schema.md)。
