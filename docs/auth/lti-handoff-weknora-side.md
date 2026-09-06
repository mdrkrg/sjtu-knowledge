# WeKnora 侧 LTI 行为说明（与 lti-handoff-design.md 对接）

WeKnora 是 LTI 1.3 **工具方**，独自承担全部协议逻辑：OIDC 第三方登录、launch 验签、身份解析（确定性键查找，不建号）、一次性票据签发与兑换。本文只描述其**对外可观察行为**，供 web 与 provisioning-daemon 两侧对接；对应 `lti-handoff-design.md` 收口的三个交互面。

## 1. 角色边界：两个问题分开回答

WeKnora 在两个独立环节分别回答两个问题，中间不做交叉判定：

- **「这个人是谁」**——[launch 时的确定性身份解析](#3-身份解析launch-时确定性两分支)，命中既有账号，签发 ticket；
- **「他能进哪个工作区」**——只在 `switch-tenant` [定向重签](#4-s2s-换票与定向重签)时校验目标租户的活跃成员资格。

launch 与默认租户换票都**不做**任何成员资格检查（ticket 本身也不携带租户信息）。这是 web 侧「成员资格仅校验、不即席补成员」取舍得以成立的 WeKnora 侧前提：账号已建而成员资格滞后的用户能顺利拿到默认租户 token，但 switch-tenant 会拒绝，失败页由 web 渲染；账号未建的用户在 launch 即 fail-closed，根本拿不到 ticket。

## 2. launch 与 ticket

Canvas 内点击入口后，WeKnora 完成 OIDC 三方登录与 `id_token` 验签（nonce/state、kid 校验、deployment_id 放行清单），解析身份成功后：

- 签发一次性短时 ticket，`302` 到 `<LTI_HANDOFF_URL>?ticket=<urlencoded 票据串>`——单个查询参数，无其他参数；`LTI_HANDOFF_URL` 未配置时 launch 渲染失败页（配置错误）。
- ticket 承载：`user_id`（WeKnora 账号 ID）、`context_id`（launch 的 context claim 原样透传，WeKnora 不解释其含义）、`roles`（原始 LTI 角色 URI 列表）。**不含**租户、成员资格或学工号——身份解析已在 launch 完成为账号，ticket 只携带解析结果。
- ticket 生命周期：单次消费；TTL 默认 120s（`LTI_TICKET_TTL`）；消费后该票据保留 24h 重放检测窗——窗口内重放得到 409（已使用），过期/不存在/超窗得到 410，两者恒可区分。
- 解析失败（claim 缺失 → 「服务配置错误」、账号未命中 → 「名单尚未同步」）与协议失败均渲染 WeKnora 自身的中文失败页（iframe 内 HTML，非 302），不会把半成品票据发给 web。
- 关键审计事件：`lti.ticket_issued` / `lti.ticket_redeemed` / `lti.ticket_redeem_denied`（拒绝事件带 reason，重放即 `reason=consumed`）。

### 2.1 同源公开端点（Canvas 对接面，非本侧消费）

协议壳另含 `POST /lti/login_initiations`（OIDC 三方登录发起，按 LTI 1.3 标准参数 302 至平台 authorize）与 `GET /.well-known/jwks.json`（工具公钥，供平台登记，不受 `LTI_ENABLE` 影响）。二者仅 Canvas/平台侧消费，web/daemon 不经此路径，参数与失败码明细不在此展开；`LTI_ENABLE=false` 时 login_initiations 与 launch 一并 404。

## 3. 身份解析（launch 时）：确定性两分支

身份解析是**确定性键查找**：无多路匹配、无兜底、**不建号**。输入是 launch custom claim 中注册行 `directory_claim` 列配置的键（Canvas 经自定义参数 `sis_user_id=$Canvas.user.sisSourceId` 注入学工号）；`sub` 仅记入审计，不参与解析。约定键：账号邮箱 = `<DirectoryUID>@users.lti.invalid`（域取 `LTI_PLACEHOLDER_DOMAIN`）、username = `DirectoryUID`。

```
OIDC 三方登录 → id_token 验签（nonce/state、kid、deployment 放行）
→ 提取 sub（审计用）/ context_id / roles / DirectoryUID（注册行 directory_claim 键）

分支一：DirectoryUID 为空
    （claim 未注入 / 注册行 directory_claim 未配置 / 用户无 SIS pseudonym）
    → 渲染「服务配置错误」失败页（面向运维；失败率突增即 claim 链路断了）

分支二：GetUserByEmail("<DirectoryUID>@users.lti.invalid") 精确等值查找
    命中 → 返回账号 → 签发一次性 ticket（120s）→ 302 web handoff
    未命中 → 渲染「名单尚未同步，请稍后再试」失败页
    （fail-closed：不查真实邮箱、不建号）
```

- **launch 路径零账号创建**：账号唯一创建方是 provisioning-daemon 的名单 sweep（`ensureUser` 用同一合成邮箱，幂等认领既有行、从不改写邮箱）。解析与名单同步天然最终一致：任一侧先到都是正确态。
- **保留域隔离**：`users.lti.invalid` 为保留域（RFC 2606），常规注册/OIDC 个人账号不得使用；解析只针对该域合成邮箱做精确查找，无注入面。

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

  403 的 `code` 字段为加法契约，`error` 文案不变（向后兼容）。`no_workspace` 是**异常态**：账号与成员资格均由 sweep 预置、先于任何 launch，redeem 时无任何活跃成员资格（tenantless 自愈也无处回填）仅见于账号被全局移除或数据异常，web 映射为 `lti_no_workspace`（「账号尚未关联工作区，请联系管理员」）；`not_a_member` 仅定向换票可触发（web 流程不使用）。

  409 语义仅对**已成功签发或显式消费**的票据生效。redeem 保持 consume-first（防并发双发），但随后的签发失败（500，或 403 `no_workspace`/`not_a_member`）会 best-effort 退票（`consumed_at` 置回 NULL），同一票据可立即重试成功，不会被锁死在 409 而被迫回 Canvas 重新 launch。

### 4.2 `POST /api/v1/auth/switch-tenant`

- 鉴权：JWT 会话（redeem 所得 token 对）；请求体 `{"tenant_id": <uint64>, "refresh_token": "…"}`。
- 行为：校验调用者对目标租户的**活跃**成员资格（非成员/停用 → 403），通过则签发目标租户的新 token 对并尽力撤销旧 refresh token；跨租户超级用户豁免成员校验（既有语义，LTI 用户不受影响），并尽力更新最近活跃租户。

## 5. 配置面（WeKnora 环境变量）

| 变量 | 语义 |
|---|---|
| `LTI_ENABLE` | 总开关，默认 false |
| `LTI_HANDOFF_URL` | launch 成功后的 302 落点；对接本设计时填 web 的 handoff 端点 |
| `LTI_HANDOFF_SHARED_SECRET` | redeem Bearer 密钥，与 web 侧同值成对 |
| `LTI_LAUNCH_URL` | 对外注册的 launch 地址（默认从请求推导，反代后建议显式配置） |
| `LTI_FRAME_ANCESTORS` | `/lti/*` 的 CSP `frame-ancestors` 来源，默认 `'self'`；对接 Canvas 需含 Canvas origin |
| `LTI_TICKET_TTL` | 票据有效期，默认 120s |
| `LTI_NONCE_MAX_AGE` | OIDC nonce/state 有效期，默认 10m |
| `LTI_PLACEHOLDER_DOMAIN` | 学工号编码域（保留域）：确定性解析的合成邮箱 `<学工号>@<域>` 与 daemon 建号邮箱同源，两侧必须同值；默认 `users.lti.invalid`（RFC 2606 保留域，常规注册/OIDC 个人账号不得使用） |
| `LTI_SELF_HANDOFF_ENABLE` | WeKnora 自托管 handoff（`GET /lti/handoff`），默认 false；对接本设计时应保持关闭——`LTI_HANDOFF_URL` 指向 web，两方案互斥 |

注册数据（`lti_registrations`：iss/client_id/授权端点/JWKS/deployment 放行清单/`directory_claim` 键名）当前无管理界面，SQL 直写；注册行的 `directory_claim` 列是**身份解析的必配项**——决定从 launch custom claim 提取学工号的键名，未配置的注册在 launch 时一律落「服务配置错误」分支。

## 6. iframe 与反代

- WeKnora 对 `/lti/*` 路径下发 `Content-Security-Policy: frame-ancestors <LTI_FRAME_ANCESTORS|'self'>`，其余路径不受影响；捆绑 nginx 已对 `/lti/*` 清除继承的 `X-Frame-Options`。
- 失败页也走同一 CSP（launch 全流程在 iframe 内完成）；web 侧的反代要求（不得 `DENY` 全站嵌入）见 design doc 运维清单，两侧互不影响。

## 7. 不由 WeKnora 承担的事项

- 课程 → 租户映射：`context_id` 对 WeKnora 是不透明串，不做任何路由（web 只读直查 grants 表）。
- 账号创建与成员资格授予：launch 路径零建号、无「未入册即补成员」路径；账号与成员资格完全由 provisioning daemon 的名单 sweep 预置。
- 角色语义：`roles` 仅原样签发进 ticket 与 redeem 响应，内部不据此授权。
