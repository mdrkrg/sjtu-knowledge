# Portal LTI 免登设计

本文记录 provisioning-web 自建 LTI 1.3 登录的设计：架构定位、库选型、身份与会话策略，以及部署配置要点。架构决策与双方案取舍见 [ADR 0004](../adr/0004-portal-own-lti-launch.md)；知识库侧既有的 WeKnora handoff 链路（[lti-handoff-design.md](lti-handoff-design.md)）不受本文影响。

## 架构定位

```
Canvas（iframe）
  ├─ Course Navigation ──→ WeKnora launch → ticket → web handoff（既有链路，零改动）
  └─ User Navigation ───→ provisioning-web 自己的 launch（本文）
                              OIDC login initiation → Canvas authorize_redirect
                              → form_post id_token → 验签 → portal session
                              OAuth 保留为凭证采集（授权/名单同步仍走 tokens 表 + 409 reconnect）
```

死循环的解法是结构性拆解：portal 的登录身份直接来自 Canvas 签名的 id_token，与「WeKnora 账号是否已由 daemon 预建」无关——WeKnora fork 零改动，不感知教师角色与 portal 存在。

## 决策一：自建 LTI 工具

采用 **@lti-tool/core**：jose + zod，无框架绑定，消费面只有「发起登录、验签、发布公钥」三件事，配套 @lti-tool/postgresql 与本项目技术栈一致。弃库迁移成本 ≈ 手写成本。

校验面比 WeKnora internal/lti 更严：nonce 由存储层一次性消费、state 精确绑定 login↔launch、拒绝未信任受众、`version` 按字面量校验。已知弱点：JWKS 仅进程内存缓存（自建 Canvas、端点稳定，影响可接受）；上游 launch config 以 deployment 行为键（portal 侧以 client-scoped storage 绕开，见脚注 C）。

与规范的偏差收敛为设计约束：

- Canvas 用户 `last_name` 为空时整个 `family_name` claim 不发，而库要求 privacy claims 必填 → patch 放宽为 optional（脚注 A）。
- 旧版 Canvas login 可能不带 deployment 字段 → login 参数以哨兵值占位（launch 的 id_token deployment claim 始终必需，来自 token 本身）。
- deployment 无白名单：靠 iss/client_id 钉死 + 签名验签放行；deployment 仅在验签通过后记录备审计，不参与验签，因而不构成未认证写入面（脚注 C）。

## 决策二：身份桥接

- 授权键取 **email**（会话身份为 Canvas 数字 id，见下条）：privacy public 下 LTI email claim 与 OAuth profile 的 primary_email 同源（均为 Canvas `User#email`，源码已核实），既有以 email 为键的 grants/course_teachers 授权链路零改动；email 缺失的极端个案落失败页。
- dev key 注入数字 Canvas user id（custom field `$Canvas.user.id`）→ LTI 会话的 `canvas_user_id` 与 OAuth profile id 同空间。
- `sis_user_id` / `lti_sub` 入会话可空列备审计；displayName 兜底 `name ?? given_name ?? email`。
- 将 sis_user_id 升级为授权主键是演进项（ADR 0003 已确立 sis 为跨服务身份权威）。

> **已知 gap（email 漂移）**：
> - Canvas email 可被用户改为个人邮箱（ADR 0003）。授权链全程按 email 查找，漂移后同一人被当作新教师：可重新授权，但课程已有 grant 时只新增一条 pending `course_teachers`，无法经 portal 接管 primary；旧 `tokens`/`course_teachers`/`portal_consents` 行残留。
> - 修复路径：随授权键迁移到 `sis_user_id` 结构性消除（ADR 0003）；迁移前若出现真实漂移，以稳定 canvas_user_id/sis 识别同一人接管 primary 或合并旧行，必要时运维手工处置。

## 决策三：会话与 iframe

- 生产会话 cookie `SameSite=None; Secure; Partitioned`（CHIPS，第三方 iframe 可携带）；dev 保持 Lax，可用 env 覆盖，仅 None+Secure 时带 `Partitioned`；清除路径同步。
- 建立会话的入口（LTI launch / OAuth callback）先撤销请求携带的旧会话并同时清除分区与非分区两种 jar，再写入对应上下文的新 cookie；请求携带多个不同会话 token 时按未登录处理（失败关闭），避免切换身份时同名双 jar 混存被解析到旧身份。
- `SameSite=None` 引入 CSRF 面：所有非 GET 会话态路由（authorize confirm / courses manage / admin / logout）增加 Origin 校验，信任配置的公开源而非请求 URL（代理安全）。应用 base 内的 `api/lti/*` 豁免——Canvas form_post 本身就是跨站 POST，防护靠钉死 iss/client_id + 验签 + state/nonce。
- CSP 对全部响应下发 `frame-ancestors <Canvas origin>`（可配置覆盖；LTI 未配置时不发头）；前置反代不得输出 `X-Frame-Options: DENY`。
- Safari 拦截第三方 cookie 时的逃逸：接受「回到 Canvas 重新点击 = 全新 OIDC flow（nonce 每次 fresh，无 apps/web handoff 一次性票据烧毁的约束）」；逃生按钮新开标签页落既有 OAuth 登录，callback 在请求**完全没有会话 cookie** 时建立顶层（非分区）会话（第一方上下文可用），作为 Safari/Firefox 的唯一可用路径（决策边界见 [ADR 0009](../adr/0009-oauth-credential-collection-only.md)）。探针页 + 延迟提交 id_token 为后续可选项。

## 决策四：LTI 与 OAuth 编排

- LTI 是唯一登录入口；OAuth 收敛为凭证采集：callback 不再建立常规会话、不下发 Set-Cookie，只把换到的 Canvas 凭证绑定到请求携带的 LTI 会话（校验 `canvas_user_id` 与 email 归一后一致，不符即失败关闭并丢弃凭证）；授权确认流程不改动，继续用该凭证校验课程归属 + 写 tokens 表供 daemon sweep。请求带 cookie 但无法解析（未知/过期/歧义）同样失败关闭，不当作逃逸；仅**完全无 cookie** 时才回退建立顶层（非分区）会话（ADR 0009）。
- 嵌入态不跳顶级 OAuth 登录页；`/courses` 的 401 只提示从 Canvas 重进，不再自动跳 OAuth；409（凭证失效）复用既有 OAuth reconnect（Canvas 授权页与其自身同源、允许被 Canvas iframe 内嵌）。

## Canvas 平台事实

Login initiation 的 deployment 字段时间线：

| Canvas 版本窗口 | login 发送字段 |
|---|---|
| < 2023-03-20 | 无 |
| 2023-03-20 → 2024-11-14 | `deployment_id` |
| 2024-11-14 后（FF off） | `deployment_id` |
| 2026-03-02 起 | `lti_deployment_id` |

学校实例（2022-H2）不发该字段 → 早于 2023-03-20。源码依据见脚注 B。

## 部署配置

Portal 侧由环境变量门控，四个必填项任一缺失即关闭应用 base 内的 `api/lti/*` 三条路由（返回 404，与 apps/web handoff 门控一致）。`APP_PUBLIC_ORIGIN` 保持为纯 origin；launch URL 由该 origin 与构建 base 组合（生产为 `/provisioning/api/lti/launch`）：

| 变量 | 语义 |
|---|---|
| `CANVAS_LTI_ISS` | Canvas origin，须与 `security.yml` 的 `lti_iss` 完全一致 |
| `CANVAS_LTI_CLIENT_ID` | 第二个 Developer Key 的 client_id |
| `CANVAS_LTI_STATE_SECRET` | OIDC state 的 HS256 密钥，≥32 字节 base64（`openssl rand -base64 32`） |
| `CANVAS_LTI_PRIVATE_KEY` | 工具私钥 PKCS#8 PEM，base64 单行；其公钥即 key 的静态 `public_jwk` |
| `CANVAS_LTI_AUTH_URL` / `CANVAS_LTI_TOKEN_URL` / `CANVAS_LTI_JWKS_URL`（可选） | 平台端点覆盖，默认取 `CANVAS_LTI_ISS` 下的标准路径 |
| `CANVAS_LTI_FRAME_ANCESTORS`（可选） | CSP frame-ancestors 源列表，默认 `CANVAS_LTI_ISS` origin |

Canvas 侧 Developer Key 注册、placement、平台核对与完整上线步骤见[部署指南](lti-deployment-guide.md)的「Portal LTI」章节。实例兼容性可先用本地探针脚本（`apps/provisioning-web/scripts/lti-canvas-probe.mjs`）验证 login/launch/JWKS 全链路与 legacy deployment 字段。

其余运行事实：会话 TTL 7 天，生产 cookie 为 CHIPS（`SameSite=None; Secure; Partitioned`）；平台 token 端点仅为库 schema 必填、launch 不使用；工具 JWKS 端点用于诊断与密钥轮换，Canvas dev key 用静态公钥。

## 脚注

**A. 库实测（2026-09）**：ltijs v7 活跃（~17k 周下载）但架构不合；**@lti-tool/core 采用**（jose + zod，MIT，2025-10 建仓，持续发布；社区小：7 stars / ~450 周下载，风险缓解 = API 面极小 + 可 vendor）；ltikit/core（RC）、@longsightgroup/lti-tool（0.1.x）、lti_ap、ims-lti 系排除。privacy claims 放宽通过 `pnpm patch` 实现，版本钉 1.2.2，升级时重放 patch。

**B. Canvas deployment 字段时间线依据**（canvas-lms git）：`1da551863f8` 引入 `deployment_id`；`0d80002adc2` 引入 FF `lti_deployment_id_in_login_request`；`4256f1e4397` 移除 FF。

**C. 存储与密钥**：adapter 五张表的 DDL 以纯 SQL 迁移收编进共享 provisioning 迁移链（共享库不容两套 drizzle journal）；运行时只用 adapter，`cleanup()` 由应用侧每 30 分钟调度。launch config 由 client-scoped storage shim 按 iss/client_id 解析——上游以 deployment 行为键，会把预注册变成未认证写入面（可被灌满上限后持久阻塞新 deployment）；deployment 仅在验签后记录。adapter 自带 session 机制不用，launch 成功后桥接到既有 `portal_sessions`。工具私钥用 env PEM、不落库；轮换时重叠发布新旧公钥。

**D. 实现位置与测试**：模块收敛在 `apps/provisioning-web/src/server/auth/lti/` 与 `src/routes/api/lti/`；契约测试钉住 @lti-tool/core 行为；e2e（T4.1–T4.6）覆盖 reconnect 分支、legacy deployment 字段、已有正式凭证（OAuth 先行授权）的完整课程中心、JWKS 端点与「LTI 会话内发起 OAuth 凭证连接不新建/替换会话」；用例明细见 `e2e/CASES.md`。覆盖边界：rig 全在 127.0.0.1（同站），第三方 cookie 语义（SameSite=None/Partitioned 实际效果）与 Safari 逃逸不在 e2e 范围，延后到远端真环境用例。
