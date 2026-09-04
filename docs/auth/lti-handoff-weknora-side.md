# WeKnora 侧 LTI 行为说明（与 lti-handoff-design.md 对接）

WeKnora 是 LTI 1.3 **工具方**，独自承担全部协议逻辑：OIDC 第三方登录、launch 验签、身份解析、一次性票据签发与兑换、身份绑定管理。本文只描述其**对外可观察行为**，供 web 与 provisioning-daemon 两侧对接；对应 `lti-handoff-design.md` 收口的四项交互面，并补齐绑定写接口的完整契约。

## 1. 角色边界：两个问题分开回答

WeKnora 在两个独立环节分别回答两个问题，中间不做交叉判定：

- **「这个人是谁」**——[launch 时的身份解析](#3-身份解析顺序launch-时)，产出 WeKnora 账号，签发 ticket；
- **「他能进哪个工作区」**——只在 `switch-tenant` [定向重签](#4-s2s-换票与定向重签)时校验目标租户的活跃成员资格。

launch 与默认租户换票都**不做**任何成员资格检查（ticket 本身也不携带租户信息）。这是 web 侧「成员资格仅校验、不即席补成员」取舍得以成立的 WeKnora 侧前提：名单未同步的用户能顺利拿到默认租户 token，但 switch-tenant 会拒绝，失败页由 web 渲染。

## 2. launch 与 ticket

Canvas 内点击入口后，WeKnora 完成 OIDC 三方登录与 `id_token` 验签（nonce/state、kid 校验、deployment_id 放行清单），解析身份成功后：

- 签发一次性短时 ticket，`302` 到 `<LTI_HANDOFF_URL>?ticket=<urlencoded 票据串>`——单个查询参数，无其他参数；`LTI_HANDOFF_URL` 未配置时 launch 渲染失败页（配置错误）。
- ticket 承载：`user_id`（WeKnora 账号 ID）、`context_id`（launch 的 context claim 原样透传，WeKnora 不解释其含义）、`roles`（原始 LTI 角色 URI 列表）。**不含**租户、成员资格或学工号——学工号不出现在 ticket 内，绑定关系只能落在[绑定表](#5-绑定管理-apiprovisioning-daemon-消费)。
- ticket 生命周期：单次消费；TTL 默认 120s（`LTI_TICKET_TTL`）；消费后该票据保留 24h 重放检测窗——窗口内重放得到 409（已使用），过期/不存在/超窗得到 410，两者恒可区分。
- 解析失败（含「无匹配账号」）与协议失败均渲染 WeKnora 自身的中文失败页（iframe 内 HTML，非 302），不会把半成品票据发给 web。
- 关键审计事件：`lti.ticket_issued` / `lti.ticket_redeemed` / `lti.ticket_redeem_denied`（拒绝事件带 reason，重放即 `reason=consumed`）。

## 3. 身份解析顺序（launch 时）

按序命中即止：

1. **launch 绑定**：`lti:{client_id}` 命名空间下的 sub 绑定；
2. **目录绑定**：`sis:{iss}` 命名空间下的学工号绑定——学工号取自 launch 自定义 claim 中**注册行 `directory_claim` 列配置的键**，该列未配置的注册跳过此步；
3. **email 完全一致**匹配既有账号；
4. **新建账号**：优先 claim 邮箱，否则占位邮箱（`LTI_PLACEHOLDER_DOMAIN`，默认 `users.lti.invalid`）；建号同时 best-effort 回写 sub 绑定。

规则保证：**从不改写已存在账号的邮箱**。step-4 建出的新账号在课程租户没有任何成员资格——这正是 daemon 预推学工号绑定的动机（与 design doc「背景与前件事实」第 2 条同一事实的两面）。

## 4. S2S 换票与定向重签

### 4.1 `POST /lti/tickets/redeem`

- 鉴权：`Authorization: Bearer <LTI_HANDOFF_SHARED_SECRET>`，恒定时间比较；缺失/不符 → 401。该密钥与平台 API key 体系完全独立。
- 请求体：`{"ticket": "…"}`（可选 `tenant_id` 供定向签发，web 流程不使用）。
- 成功 200：

  ```json
  {"user_id": "…", "context_id": "…", "roles": "[\"…\"]", "access_token": "…", "refresh_token": "…"}
  ```

  token 对签发的是**默认租户**（用户主工作区）。默认租户解析与登录路径一致，含 tenantless 自愈：`users.tenant_id` 为 0 但存在活跃成员资格（provisioning daemon 在 tenantless 模式建号的稳定态：只写 `tenant_members`、不回写 `users.tenant_id`）时，取最早活跃成员资格所在租户签发，并尽力回填主工作区；确无任何可用租户（无成员资格，或成员资格对应租户均已不存在）才返回 403 `no_workspace`。`roles` 是**原始角色 URI 数组的 JSON 字符串**（与 design doc 的防御性解析提示一致）。
- 错误契约：

  | 状态 | 场景 | body |
  |---|---|---|
  | 400 | 请求体非法/ticket 缺失 | `{"error":"invalid request"}` |
  | 401 | 共享密钥缺失或错误 | `{"error":"unauthorized"}` |
  | 403 | 用户无主工作区 | `{"error":"…","code":"no_workspace"}` |
  | 403 | 带 `tenant_id` 且非该租户成员 | `{"error":"…","code":"not_a_member"}` |
  | 409 | 票据已被消费（重放） | `{"error":"ticket already used"}` |
  | 410 | 票据不存在/过期/超重放窗 | `{"error":"ticket invalid or expired"}` |
  | 500 | 服务内部错误 | `{"error":"server error"}` |

  403 的 `code` 字段是加法契约（web 当前流程不会触发这两种：名单同步覆盖的无主工作区用户极少，且 web 不做定向换票）；保留原 `error` 文案，向后兼容。

  409 语义仅对**已成功签发或显式消费**的票据生效。redeem 保持 consume-first（防并发双发），但随后的签发失败（500，或 403 `no_workspace`/`not_a_member`）会 best-effort 退票（`consumed_at` 置回 NULL），同一票据可立即重试成功，不会被锁死在 409 而被迫回 Canvas 重新 launch。

### 4.2 `POST /api/v1/auth/switch-tenant`

- 鉴权：JWT 会话（redeem 所得 token 对）；请求体 `{"tenant_id": <uint64>, "refresh_token": "…"}`。
- 行为：校验调用者对目标租户的**活跃**成员资格（非成员/停用 → 403），通过则签发目标租户的新 token 对并尽力撤销旧 refresh token；跨租户超级用户豁免成员校验（既有语义，LTI 用户不受影响），并尽力更新最近活跃租户。

## 5. 绑定管理 API（provisioning-daemon 消费）

端点 `/api/v1/lti/bindings`，鉴权为**平台 API key + `manage_members` 能力**（`X-API-Key` 头）；无能力 → 401/403。与 redeem 的共享密钥体系相互独立，互不通用。

### 5.1 推送 `POST /api/v1/lti/bindings`

```json
{"registration_id": 1, "external_uid": "<学工号>", "user_id": "<WeKnora 账号 ID>"}
```

- **引用式**：`registration_id` 必须对应 `lti_registrations` 已有行；绑定命名空间 `sis:<该注册行的 issuer>` 由服务端从注册行推导，daemon 不拼装 issuer——查不到注册行 → 400 `unknown registration`。
- **写入时校验目标账号**：不存在 → 400 `unknown user`；已停用 → 422 `user inactive`；无主工作区（`users.tenant_id == 0`）→ 422 `user has no workspace`。第三条是**写入时刻**的硬校验：绑定目标必须已有主工作区。tenantless 但有活跃成员资格的账号经一次成功登录/兑换即由默认路径自愈回填主工作区（见 [4.1](#41-post-ltiticketsredeem)），此后 daemon 幂等重推即可预置目录绑定；回填前该账号的 launch 认领走 email/launch 绑定路径。
- upsert 幂等：同一 `(authority, external_uid)` 重推只更新映射，不产生重复行；成功 200 返回落库值 `{authority, external_uid, user_id, resolved_via}`。
- 持久化错误 → 500 `server error`。
- 审计：`lti.binding_pushed`。

对 daemon「推送失败只记日志、置位标记重试」的自愈语义：上述 4xx 均为**确定性**失败（重推结果不变），只有 5xx/网络错误值得留待下一轮——收敛标记可按此区分，避免无意义的重试风暴。

### 5.2 删除 `DELETE /api/v1/lti/bindings`

```json
{"registration_id": 1, "external_uid": "<uid>", "scope": "directory"}
```

- `scope` 缺省 `directory`：删 `sis:{iss}` 行；`launch`：删 `lti:{client_id}` 行——launch sub 绑定此前没有任何管理入口，这是其唯一非 SQL 清理手段（例如绑定指向了错误账号时，删除后该用户重走四步解析）。
- 删除 0 行 → 404（幂等语义：不存在即可，daemon 重复 DELETE 得 404 而非错误）；成功 → 204 无 body。
- `registration_id` 无法解析、scope 非法、必填字段缺失 → 400。
- 审计：`lti.binding_deleted`。

## 6. 配置面（WeKnora 环境变量）

| 变量 | 语义 |
|---|---|
| `LTI_ENABLE` | 总开关，默认 false |
| `LTI_HANDOFF_URL` | launch 成功后的 302 落点；对接本设计时填 web 的 handoff 端点 |
| `LTI_HANDOFF_SHARED_SECRET` | redeem Bearer 密钥，与 web 侧同值成对 |
| `LTI_LAUNCH_URL` | 对外注册的 launch 地址（默认从请求推导，反代后建议显式配置） |
| `LTI_FRAME_ANCESTORS` | `/lti/*` 的 CSP `frame-ancestors` 来源，默认 `'self'`；对接 Canvas 需含 Canvas origin |
| `LTI_TICKET_TTL` | 票据有效期，默认 120s |
| `LTI_NONCE_MAX_AGE` | OIDC nonce/state 有效期，默认 10m |
| `LTI_DIRECTORY_CLAIM` | 自定义 claim 键名默认值（注册行 `directory_claim` 列可逐注册覆盖） |
| `LTI_PLACEHOLDER_DOMAIN` | 建号占位邮箱域，默认 `users.lti.invalid` |
| `LTI_SELF_HANDOFF_ENABLE` | WeKnora 自托管 handoff（`GET /lti/handoff`），默认 false；对接本设计时应保持关闭——`LTI_HANDOFF_URL` 指向 web，两方案互斥 |

注册数据（`lti_registrations`：iss/client_id/授权端点/JWKS/deployment 放行清单/`directory_claim` 键名）当前无管理界面，SQL 直写；注册行的 `directory_claim` 列非空才启用目录绑定解析。

## 7. iframe 与反代

- WeKnora 对 `/lti/*` 路径下发 `Content-Security-Policy: frame-ancestors <LTI_FRAME_ANCESTORS|'self'>`，其余路径不受影响；捆绑 nginx 已对 `/lti/*` 清除继承的 `X-Frame-Options`。
- 失败页也走同一 CSP（launch 全流程在 iframe 内完成）；web 侧的反代要求（不得 `DENY` 全站嵌入）见 design doc 运维清单，两侧互不影响。

## 8. 不由 WeKnora 承担的事项

- 课程 → 租户映射：`context_id` 对 WeKnora 是不透明串，不做任何路由（web 只读直查 grants 表）。
- 成员资格授予：无「未入册即补成员」路径；名单与成员资格完全由 provisioning 管理。
- 角色语义：`roles` 仅原样签发进 ticket 与 redeem 响应，内部不据此授权。
