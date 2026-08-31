# LTI 免登进入：web 与 provisioning 侧设计

用户在 Canvas 课程内点击入口即可免登进入知识库应用。整条链路的角色分工：Canvas 是平台方（iframe 宿主、签名身份的权威来源）；WeKnora 是工具方，独自承担全部 LTI 协议逻辑；web（sjtu-knowledge）保持替代前端的定位，只新增「换票 + 课程路由 + 会话建立」的 handoff 职责；provisioning-daemon 延续课程开通与名单同步的本职，新增身份绑定预推。本文设计 web 与 provisioning 两侧，并在开篇收口三项关键取舍：

- 课程→租户映射取**只读直查**：web 以只读连接直接查 provisioning `grants` 表，不做同步副本。
- iframe 兼容采用 **CHIPS 分区 cookie**，配逃逸页兜底。
- 成员资格**仅校验**：未入册用户不做即席补成员，渲染失败页；web 侧不出现任何 LTI 角色语义。

## 背景与前件事实

本设计依赖的身份事实，全部来自 Canvas 与 LTI 协议的固有行为：

1. launch 凭证中 Canvas 签名的用户标识是 `sub`——每用户一个 UUID，同一 Canvas 实例内跨课程稳定，但与任何目录数据（email、学工号）**均不可互相推导**；学工号（SIS id）只有在 Canvas 管理员配置了自定义参数注入时才会出现在 launch claim 中。
2. launch 时 WeKnora 按序解析「这位用户对应哪个账户」：已知绑定 → 目录标识符（学工号）绑定 → email 完全一致 → 新建账号，命中即止。由此产生一个结构性风险：名单预建的用户若没有绑定、且 Canvas 邮箱与建号邮箱不一致，解析会落到新建账号——新账号在课程租户没有任何成员资格。这是 daemon 侧预推绑定的根本动机（见下文）。
3. launch 成功的终点是一个**一次性短时 ticket**：单次使用、有效期约两分钟、仅携带用户标识与标准课程 context 声明（不预判租户归属），WeKnora 随即 302 浏览器至 web 的 handoff 端点。

```
Canvas iframe
  │ 点击 Course Navigation 入口
  ▼
WeKnora（Tool，LTI 协议唯一承担方）
  │ OIDC 第三方登录 → launch 验签 → 身份解析（绑定 → 目录 → email → 建号）
  │ 签发一次性短时 ticket
  │ 302 → web /api/auth/lti/handoff?ticket=…
  ▼
web（handoff：探测 cookie → S2S 换票 → 课程路由 → 定向签发 → 建会话）
  │
  ▼
此后与密码/OIDC 登录完全同一套会话体系，业务路由零改动
```

web 侧需要消费的 WeKnora 对外交互面仅四个（只描述行为，不涉内部实现）：

1. launch 成功后 302 到 `handoff 地址?ticket=…`；
2. `POST /lti/tickets/redeem`——凭专用共享密钥（Bearer 头）S2S 换票，返回用户标识、context 声明与**默认租户**的 token 对；409 表示票据已被使用、410 表示不存在或过期；
3. 既有 `switch-tenant` 能力——凭默认租户 token 对目标租户重签，内部校验活跃成员资格；
4. 目录绑定写接口——供 provisioning 预推「学工号 → 账户」映射，幂等 upsert。

一个协议约束决定了换票顺序：`context_id` 只能从 redeem 的**响应**里拿到，而定向重签必须先知道目标租户——因此「默认租户换票、再按课程路由结果 switch-tenant 重签」是唯一可行次序，单次往返的定向换票不成立。

## web 侧

### handoff 端点：两段式

**第一段（无 confirm 参数）——cookie 探测中转页。** 返回一个内联 JS 的轻量页面，通过两次请求 `/api/auth/lti/cookie-probe`（第一次种探测 cookie、第二次回报是否携带；探测 cookie 属性与正式会话 cookie 完全一致，含 Partitioned）判定当前上下文能否持有会话：

- 能（Chrome 等支持 CHIPS 的浏览器；Firefox 虽不支持 CHIPS，但默认自动分区第三方 cookie，效果等同）→ 立即自动继续换票，用户无感；
- 不能（Safari 等完全拒绝第三方 cookie 的浏览器）→ 展示「在完整界面打开」按钮，`window.open` 新开标签页在第一方上下文完成同一换票流程。

ticket 在本段**保持未消费**。这是逃逸路径成立的硬前提：ticket 单次使用，先烧掉再发现 cookie 被拒，新标签页将无票可换。ticket 有效期仅约两分钟，逃逸页文案需提示尽快点击；超时则引导从 Canvas 重新进入。

**第二段（confirm=1）——消费与建会话。** 依次：

1. S2S redeem 取回 `{user_id, context_id, roles, access_token, refresh_token}`（响应中 `roles` 是 JSON 字符串，需防御性解析；本侧不使用角色，仅透传记录）；
2. 课程路由（见下节）：`context_id` 命中课程 → 以默认 token 调 `switch-tenant` 重签为目标租户 token（成员资格由 WeKnora 校验，未通过即「名单未同步」失败）；`context_id` 为空（课程外入口）→ 直接以默认租户登录；
3. `createAppSession()` 建本地会话，`303` 至首页清掉 URL 中的票据，响应 `no-store`、`no-referrer`。

switch-tenant 重签顺带更新 WeKnora 侧的最近活跃租户——从课程进入自然落在该课程的工作区，与现有前端「活跃工作区」语义吻合。

失败统一 `303 /?lti_error=<code>`，展示收敛在 AuthGate（与现有 `oauth_error` 同一机制）：

| code | 场景 | 用户所见含义 |
|---|---|---|
| `lti_ticket_used` | 票据重放（409） | 链接已被使用，请从 Canvas 重新进入 |
| `lti_invalid_ticket` | 票据无效/过期（410） | 链接已过期，请从 Canvas 重新进入 |
| `lti_course_unmapped` | 课程未路由到租户 | 课程未开通知识库服务 |
| `lti_membership_missing` | switch-tenant 成员校验未过 | 名单尚未同步，请稍后再试 |
| `lti_no_workspace` | redeem 403 账号无主工作区 | 账号尚未关联工作区，请联系管理员 |
| `lti_provider_unavailable` | redeem/重签网络或服务故障 | 服务暂时不可用 |
| `lti_misconfigured` | 共享密钥或路由数据源缺失 | 服务配置错误（面向运维） |

handoff 属 GET 导航，不触发现有 CSRF 拦截（后者只管非 GET），无需特判。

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

由 `SameSite=Lax` 改为 `SameSite=None; Secure; Partitioned`（生产环境）：

- iframe 是第三方上下文，Lax cookie 不会被附带，LTI 进入后应用不可用——这是改动的根本原因；
- `Partitioned`（CHIPS）使 Chrome 在逐步封禁第三方 cookie 的趋势下仍能在 iframe 内建立可用会话；Firefox 以自动分区达到同类效果；Safari 等不支持的浏览器忽略该属性，回落到逃逸页路径，行为正确；
- 代价已被接受：iframe 内建立的分区会话无法在第一方标签页复用，逃逸页会重新换票（ticket 未消费，成立）；
- 清除 cookie 的路径同步携带相同属性，否则清不掉分区 jar；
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

### 为什么必须由 daemon 预推（身份链闭环）

名单预配在时刻上把课程成员资格授予了「按 email 建出的 WeKnora 账户」，而 launch 时身份解析的输入是 Canvas 签名的 `sub` / 目录标识符——两者之间唯一的桥是**建号时刻就已知的学工号 ↔ userId 对应关系**。把这张映射提前固化进 WeKnora 的绑定表，launch 匹配才不必依赖「两边邮箱恰好一致」这一脆弱假设（缺绑定的具体失败模式见「背景与前件事实」第 2 条）。

运行期也无从补救：handoff 的全部工作限定在两次连续的 S2S 调用（换票与定向重签）内完成，不做跨服务身份查询；daemon 在 sweep 时同时握有学工号与建号返回的 userId，是唯一能补齐这层映射的角色。

### 推送流程与自愈

- 名单 sweep 完成 ensureUser + addMember 后，凡学工号可得，即向 WeKnora 推送一条绑定（LTI 注册引用 + 学工号 → userId）。WeKnora 侧按注册信息自行推导命名空间并 upsert，幂等重推不产生重复。
- **自愈依赖状态收敛而非差分触发**：ensureUser/addMember 只在名单变化时执行，学生一旦 active 后续 sweep 不会再走该路径——绑定失败若只记日志，将永远没有重试机会；学工号后到（仅更新 enrollments 行、不触发推送动作）同理。因此 `enrollments` 新增 `lti_binding_pushed_at`（可空时间戳）：sweep 每轮对「学工号非空 ∧ weknora_user_id 非空 ∧ 标记为空」的行执行推送，成功置位，失败保留空值留给下一轮；学工号变化时重置标记，使 Canvas 侧修正后能重新绑定。
- 推送失败**只记日志、不阻断 sweep**，配合上述状态收敛即构成完整的重试语义。
- 鉴权复用现有平台 API key（能力清单已覆盖所需），无新增凭证。
- 已知缺口如实记录：教师侧学工号在当前流程中始终缺失，教师暂无法预推绑定，靠 WeKnora 的 email 匹配兜底；未来教师标识补齐后同一路径即可覆盖。

### 配置

| 变量 | 语义 |
|---|---|
| `LTI_REGISTRATION_ID` | WeKnora 侧 LTI 注册记录主键；未设置即推送禁用 |

## 表盘点

两侧均**零新增表**；provisioning 侧新增两列，以手写迁移 `0004_lti_routing.sql` 追加（沿用 0001–0003 的手写模式，既有环境零漂移）；文件头注明上线前无生产数据时可整体压缩回 0000（删 0001–0004、由 schema 重新生成、重建 dev 库）：

- web：完全复用既有会话表，handoff 不引入任何持久化新状态（ticket 状态由 WeKnora 管理）。
- provisioning 新增列：`grants.lti_context_id`（唯一索引，daemon 回填，web 只读消费）、`enrollments.lti_binding_pushed_at`（绑定推送收敛状态）。
- provisioning 既有字段消费：`enrollments.student_sis_user_id` + `weknora_user_id`（绑定推送的数据源）。
- WeKnora 侧的绑定表等新增存储属于该系统，此处不展开。

## 安全要点

- ticket 三重约束（单次、短时、兑换即清参）由 WeKnora 保障，web 只需不在日志/页面泄漏其值；重放与过期以不同错误码区分。
- 共享密钥与 WeKnora 侧成对配置；web 侧缺失即整条通道关闭，不存在匿名降级路径。
- 课程路由不扩大攻击面：context 声明存于服务端签发的 ticket 之内，浏览器只持有不透明票据串，本无从篡改；真正的风险是路由数据错配，而定向重签强制成员资格校验——错配最多让用户进入一个其本就是成员的工作区，或落入失败页，权限面始终由成员资格决定，无提权路径。「你是谁」与「你能进哪个课程」始终由两个独立环节判定。
- 运维清单：web 前置反代不得对页面输出 `X-Frame-Options: DENY`（代码库内无此头，属反代配置事项）；Canvas origin 需被允许嵌入。
