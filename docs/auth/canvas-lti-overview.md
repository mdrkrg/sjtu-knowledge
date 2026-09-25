# Canvas LTI 接入设计概览

本文是 Canvas LTI 免登接入的全链路设计概览与文档入口；身份键决策见 [`docs/adr/0003-lti-sis-identity-key.md`](../adr/0003-lti-sis-identity-key.md)，机制细节与运维清单见文末文档地图。

## 术语

| 词 | 意思 |
|---|---|
| **launch** | 用户在 Canvas 课程导航中点击工具入口的动作，Canvas 将签名身份凭证（id_token）POST 给工具端点。 |
| **sub** | 凭证中的用户标识，Canvas 为每个用户生成的 UUIDv4（首次触发 LTI 时生成，源码核实：`lib/lti/messages/jwt_message.rb:117` → `user.lookup_lti_id`），同实例内终身不变，但与任何目录数据（email、SIS id）不可互相推导。 |
| **sis_user_id** | Canvas 学工号，经自定义参数注入 launch custom claim，是 WeKnora 账号/成员与知识库 handoff 的唯一身份权威；Portal 授权键仍为规范化 `primary_email`（见 ADR 0003）。 |
| **ticket** | launch 成功后 WeKnora 签发的一次性短时凭据（≤120s），仅携带账号标识与标准 context 声明（context_id/roles），不预判租户归属。 |
| **handoff** | web 接收 ticket、完成换票、课程路由与目标租户定向签发的环节。 |
| **S2S** | server-to-server：web 后端直接调用 WeKnora 后端，不经浏览器中转。 |

## 目标与非目标

目标：用户从 Canvas 课程内点击入口即可免登进入知识库应用（Course Navigation placement）；身份以 Canvas 为权威来源并归并到既有 WeKnora 账户；apps/web 保持「WeKnora 替代前端」定位，不引入任何 LTI 协议逻辑，密码与 OIDC 登录入口保留。

v1 范围之外：Deep Linking / AGS / NRPS 等 LTI Advantage 服务；WeKnora 现有 JWT 格式、users 表结构与 RBAC 不改动；课程路由不做动态开通。

## 整体架构

角色分工：Canvas 是平台方（Platform），WeKnora 是工具方（Tool，全系统唯一），web 不参与 LTI 协议，provisioning-daemon 预置账号与成员资格。

```
Canvas（iframe 内）
  │ ① POST login_initiations → ② 重定向 Canvas 授权端点（OIDC 第三方发起登录）
  │ ③ form_post id_token（RS256；sub / roles / context / custom claim sis_user_id）
  ▼
WeKnora  POST /lti/launch
  │    验签（JWKS 缓存）+ aud/exp/nonce/deployment 校验
  │    身份解析：精确查找 <sis_user_id>@users.lti.invalid（fail-closed，零建号）
  │    签发一次性 ticket → 302 ↓
web  GET /api/auth/lti/handoff?ticket=…
  │ ⑤ S2S redeem 取默认租户 token 对 → 只读直查 grants.lti_context_id 路由课程租户
  │    → switch-tenant 定向重签（WeKnora 校验活跃成员资格）→ createAppSession() → 303 清参
  ▼
此后与密码/OIDC 登录完全同一套会话体系，业务路由零改动。
```

分层理由：LTI 协议复杂度收敛在 WeKnora 的一个独立包内；课程/租户路由属部署方语义，收敛在 web 侧，WeKnora 不出现 course/grants 概念，fork 代码可整体提交上游；web 只新增一个 handoff 路由，官方 UI、本项目 web、MCP 三端面对同一身份体系。

## 身份模型

用户标识共三层，接入只调整前两层：

- **认证键**：此前 email+密码或 OIDC，现增加 Canvas 签名的 launch 身份。
- **归并键**：`sis_user_id`（决策与理由见 ADR 0003）——账号 email 是其确定性编码 `<sis>@users.lti.invalid`，launch 解析为一次精确查找，无多路匹配、无建号；`sub` 仅记审计、不参与解析。
- **内部代理键**：WeKnora 自身 uuid 完全不变，JWT claims、业务表、session 继续使用；既有 schema 无需数据迁移（仅新增下述三张 LTI 表）。

账号与成员资格由 provisioning-daemon 在 sweep 中确定性预置（建号、加成员先于任何 launch）；名单未同步的用户在 launch 即被 fail-closed 拦截，根本拿不到 ticket。Canvas 侧不可归并的用户（无 SIS pseudonym、实例关闭 read_sis）持久落「名单尚未同步」失败页，不引入 email 兜底。

## WeKnora 侧存储概览

新增三张表，现有表结构不动：`lti_registrations`（iss+client_id、deployment 放行清单、JWKS 缓存、`directory_claim` 键名——身份解析必配）、`lti_tickets`（token_hash 唯一、user_id、context_id、expires_at、consumed_at；**重放检测用墓碑**——消费后行保留 24h，窗口内重放可区分 409 已使用与 410 不存在/过期）、`lti_tool_keys`（工具签名密钥对，私钥加密入库）。对外行为契约见 [`lti-handoff-weknora-side.md`](./lti-handoff-weknora-side.md)。

明确不存储：Canvas 用户目录资料；「学工号→账号」映射表（身份可推导，ADR 0003）。

## 各系统职责

- **WeKnora（fork）**：公开端点 `POST /lti/login_initiations`、`POST /lti/launch`、`GET /.well-known/jwks.json`；受保护端点 `POST /lti/tickets/redeem`（专用共享密钥，Bearer 头）与 `switch-tenant` 定向重签。不设课程白名单、不查 provisioning 库；角色仅随 ticket 透传，成员资格只在定向重签时校验（仅校验、不即席补成员）。
- **apps/web**：唯一新增 `GET /api/auth/lti/handoff`——S2S redeem → 只读直查 provisioning `grants`（键 `lti_context_id`，daemon 回填）→ switch-tenant 重签 → 建会话 → 303 清参。会话 cookie 全局改为 `SameSite=None; Secure; Partitioned`（iframe 第三方上下文可携带）；浏览器拒绝第三方 cookie 时（Safari）由「在完整界面打开」逃逸页在新标签页第一方上下文完成同一流程。
- **provisioning-daemon**：既有供给与名单 sweep 即预置路径——`ensureUser`/`addMember` 用合成邮箱（username = 学工号），名单按 sis id diff 收敛，课程调用携带 `include[]=lti_context_id` 回填路由键。无任何 LTI 专属配置。
- **Canvas（纯运维）**：Developer Key 注册（工具公钥指向 JWKS、OIDC initiation 与 launch URI、Course Navigation placement）、自定义参数注入 `sis_user_id=$Canvas.user.sisSourceId`、生产环境提请 root account 管理员配置。

## 部署核对清单（自建 Canvas 联调实测）

1. Canvas `security.yml` 的 `lti_iss` 必须与注册表 issuer 一致。该文件由
   `config/security.yml.example` 生成，未显式覆盖时 `lti_iss` 就取 example 的默认值
   `https://canvas.instructure.com`；删掉该行则 `iss` 为空、在工具侧验签失败。
2. WeKnora 的 SSRF 防护默认拦内网 JWKS 抓取：`SSRF_WHITELIST_EXTRA=<canvas域名>` 放行动态抓取，或将 JWKS 静态写入注册行。
3. 容器内 DNS：自建 Canvas 域名需给 WeKnora 容器加 `extra_hosts`，否则动态抓取失败。
4. `deployment_ids` 是 JSON 数组字符串：留空放行全部部署，非空则 id_token 的 deployment_id（`1:<hex>` 含 shard 前缀）必须在清单内。
5. `LTI_HANDOFF_URL` 指向 **web** 的 handoff 端点，误指 WeKnora 自身会被 Auth 中间件 401；`LTI_SELF_HANDOFF_ENABLE` 保持关闭。
6. 排障抓手：Canvas 容器 `production.log` 看 500 堆栈；WeKnora 侧按 login_initiations / launch / redeem 三段日志定位断点。

## 安全要点

WeKnora 自此为 web 签发身份凭证，`JWT_SECRET` 泄露同时危及 web——生产禁用随机密钥兜底，nonce/state HMAC 依赖其稳定。ticket 由单次使用 + ≤120s + 兑换成功即清 URL 参数三重约束，query string 传递的暴露面与 OIDC code 相当（短时、单次、HTTPS，`Referrer-Policy: strict-origin-when-cross-origin`）。launch 验签记录 deployment_id 日志以便运维识别实际部署清单。课程路由在 web 侧不扩大攻击面：ticket 与 context 声明均来自验签后的 launch，定向重签强制成员资格校验，伪造 context_id 至多落入默认租户或失败页，无提权路径。iframe 面：`frame-ancestors` 含 Canvas origin，前置反代不得以 `X-Frame-Options: DENY` 阻断 web。

## 文档地图

| 文档 | 职责 |
|---|---|
| [`docs/adr/0003-lti-sis-identity-key.md`](../adr/0003-lti-sis-identity-key.md) | 身份键决策（design intention） |
| [`docs/adr/0004-portal-own-lti-launch.md`](../adr/0004-portal-own-lti-launch.md) | Portal 自建 LTI 登录决策（双工具架构、死循环拆解） |
| [`docs/auth/portal-lti-launch-design.md`](./portal-lti-launch-design.md) | Portal LTI 免登的选型、Canvas 实测与设计（@lti-tool/core、部署配置） |
| [`docs/auth/lti-handoff-design.md`](./lti-handoff-design.md) | web 与 provisioning 侧机制设计（换票次序、课程路由、会话 cookie、失败页语义） |
| [`docs/auth/lti-handoff-weknora-side.md`](./lti-handoff-weknora-side.md) | WeKnora 对外行为契约（launch 解析、ticket、redeem、配置面） |
| [`docs/auth/lti-deployment-guide.md`](./lti-deployment-guide.md) | 上线步骤、Portal LTI 配置、迁移、验收与故障对照 |
| [`docs/provisioning-service/api-reference.md`](../provisioning-service/api-reference.md) | Canvas 与 WeKnora 端点契约（含 include 参数与权限） |
| [`docs/provisioning-service/db-schema.md`](../provisioning-service/db-schema.md) | provisioning 表结构（grants 路由键、enrollments 身份键） |
| [`docs/provisioning-service/known-gaps.md`](../provisioning-service/known-gaps.md) | 已知边界与暂不处理项（以标题引用） |
