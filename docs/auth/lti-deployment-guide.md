# LTI 免登进入：部署侧配置指南

面向运维的上线操作手册。设计背景见 `lti-handoff-design.md`，WeKnora 侧行为见 `lti-handoff-weknora-side.md`，Portal 自建 LTI 登录见 `portal-lti-launch-design.md`。

## 开关一览

LTI 全部能力由环境变量门控，未设置即关闭，可灰度上线：

| 组件 | 变量 | 未设置时 |
|---|---|---|
| web | `LTI_HANDOFF_SHARED_SECRET` | handoff 端点 404，LTI 入口关闭 |
| web | `PROVISIONING_DATABASE_URL` | handoff 报 `lti_misconfigured` |

身份键为学工号（`sis_user_id`）：WeKnora 账号邮箱 = `<sis_user_id>@users.lti.invalid`、username = 学工号，由 daemon sweep 确定性预建；launch 零建号，绑定推送与映射存储不存在。

## 上线步骤

### 1. 数据库迁移（增量，不动现存资源映射）

- provisioning 库：执行一次 `pnpm --filter @sjtu-knowledge/provisioning-core run db:migrate`，应用 `0004_lti_routing.sql`（`grants.lti_context_id` 可空列 + 唯一索引；`enrollments` 身份键改为 `student_sis_user_id`，`student_email` 转可空展示列）；Portal 自建 LTI 另由同链路 `0005_lti_tool.sql`（Portal LTI 适配表）与 `0006_portal_lti_sessions.sql`（`portal_sessions` 的 LTI 列）承担。迁移链由 `packages/provisioning-core` 拥有；WeKnora 侧 `lti_registrations` / `lti_tickets` / `lti_tool_keys` 属 WeKnora（fork），不在本仓迁移链。幂等，可先迁后部署。
- 键变更要求 `enrollments` 现存行的学工号非空：无生产数据的环境按 0004 文件头决策整体压缩回 0000 重建；有留存数据的开发库先人工补齐学工号或清空名单表。
- web 库：无 schema 变更，compose 的 `web-migrate` 照常自动执行。

### 2. provisioning 库只读角色（供 web 课程路由）

```sql
CREATE ROLE web_lti_readonly LOGIN PASSWORD '<密码>';
GRANT CONNECT ON DATABASE provisioning TO web_lti_readonly;
GRANT USAGE ON SCHEMA public TO web_lti_readonly;
GRANT SELECT ON grants TO web_lti_readonly;
```

只授 `grants` 的 SELECT，杜绝误写。

### 3. daemon 部署

daemon 无 LTI 专属配置：建号与加成员复用现有平台 API key（需含 `system_users_manage` 与 `manage_members` 能力，无新增凭证）。部署后等待一轮 sweep，确认：

- `grants.lti_context_id` 已回填（Canvas 课程接口 `include[]=lti_context_id`）；
- 日志中出现 `ensureUser`（合成邮箱）与加成员成功记录（名单内学生）；
- Canvas 侧课程级 `read_sis` 未被实例覆写关闭且用户有 SIS pseudonym：教师/学生行的学工号在 enrollment 的嵌套 `user.sis_user_id` 返回（`include[]=sis_user_id` 不是可见性开关，真正判定是课程级 `read_sis`，缺失时先核对实例覆写，见 [api-reference §1](../provisioning-service/api-reference.md)）；缺失即 fail-closed（名单 partial、教师成员 deferred、LTI 渲染「名单尚未同步」）。

### 4. WeKnora 侧核对（工具方）

- `LTI_ENABLE=true`；
- `LTI_HANDOFF_URL` 指向 web 的 handoff 端点，默认根路径部署为
  `https://<web 域名>/api/auth/lti/handoff`；使用可选 `/web/` base 时为
  `https://<站点域名>/web/api/auth/lti/handoff`；
- `LTI_HANDOFF_SHARED_SECRET` 与 web 侧**同值成对**；
- `LTI_FRAME_ANCESTORS` 包含 Canvas origin；
- 注册行（iss / client_id / JWKS 等）已 SQL 写入；注册行 `directory_claim` 列配置为 Canvas 自定义注入的 claim 键名（身份解析必配，缺失即 launch 渲染「服务配置错误」）；
  示例：

  ```sql
  INSERT INTO lti_registrations
    (issuer, client_id, deployment_ids, auth_endpoint, jwks_uri, directory_claim, enabled)
  VALUES
    ('<canvas_issuer>', '<client_id>', '<["<deployment_id>"]或留空>',
     'https://<canvas_url>/api/lti/authorize_redirect',
     'https://<canvas_url>/api/lti/security/jwks', 'sis_user_id', TRUE);
  ```

- `LTI_PLACEHOLDER_DOMAIN` 为 `users.lti.invalid`，与 daemon 侧合成邮箱域同值。

### 5. web 配置与最后部署

应用默认仍构建在根路径。生产使用 `/web/` 时，构建阶段设置
`APP_BASE_PATH=/web/`；构建容器镜像时传入 `--build-arg APP_BASE_PATH=/web/`。
该变量是构建配置，不得拼入 `APP_PUBLIC_ORIGIN`。`just test-e2e` 固定重建并冒烟验证
`/web/` 与 `/provisioning/` 的生产构建、静态资源和重定向；设置 `LTI_E2E_SUBPATH=1`
后，完整 LTI 套件也会运行在这两个子路径下。
Compose 部署可在构建时设置 `WEB_APP_BASE_PATH=/web/`；不设置仍使用 `/`。

`apps/web/.env`（compose 部署经 `env_file` 注入）：

| 变量 | 值 |
|---|---|
| `LTI_HANDOFF_SHARED_SECRET` | 与 WeKnora 同值 |
| `PROVISIONING_DATABASE_URL` | `postgresql://web_lti_readonly:<密码>@<provisioning 库地址>:5432/provisioning` |
| `SESSION_COOKIE_SAMESITE`（可选） | 仅本地调试用；生产保持默认 |

网络注意：provisioning-db 默认只发布在宿主机 `127.0.0.1:5432`，web 容器需可达（host gateway 或共享 compose 网络）。

### 6. 反向代理

- Nitro 按构建时的 `baseURL` 匹配路由，反向代理必须将 `/web/**` 与
  `/provisioning/**` 前缀原样转发，不能在发往上游时剥离前缀；
- 无尾斜杠入口应规范化到 `/web/`、`/provisioning/`；
- web 前置反代不得对页面输出 `X-Frame-Options: DENY`；
- Canvas origin 需允许嵌入 web（iframe 宿主）。

Caddy 示例（`reverse_proxy` 默认保留完整请求 URI；不要使用会剥离匹配前缀的
`handle_path`）：

```caddyfile
knowledge.example.edu {
	redir /web /web/ 308
	reverse_proxy /web/* web:3000

	redir /provisioning /provisioning/ 308
	reverse_proxy /provisioning/* provisioning-web:3000
}
```

### 7. 会话 cookie 行为变化（无需操作）

生产环境会话 cookie 由 `SameSite=Lax` 变为 `SameSite=None; Secure; Partitioned`。既有已登录用户的旧 cookie 在第一方上下文仍有效，**不强制登出、无需清会话表**；仅 iframe 内使用需从 Canvas 入口重新登录一次以取得分区 cookie。

## Portal LTI（第二个 Developer Key）

Portal（provisioning-web）自建 LTI 1.3 登录，与上文知识库 handoff 链路是两条独立通道：知识库入口用 WeKnora 的 Developer Key，Portal 入口用第二个 Developer Key。设计与选型见 `portal-lti-launch-design.md`，决策见 [ADR 0004](../adr/0004-portal-own-lti-launch.md)；本链路不依赖 WeKnora、`LTI_HANDOFF_SHARED_SECRET` 或 provisioning 只读角色。

### 1. Canvas Developer Key 注册

新建 **LTI 1.3 Developer Key**（与 daemon 的 OAuth key 分开）。默认根路径部署配置：

- `privacy_level: public`
- `target_link_uri: https://<portal 域名>/`
- `oidc_initiation_url: https://<portal 域名>/api/lti/login`
- `redirect_uris: https://<portal 域名>/api/lti/launch`
- 静态 `public_jwk: { "kty": "RSA", "n": "...", "e": "AQAB", "kid": "...", "alg": "RS256", "use": "sig" }`，由 `CANVAS_LTI_PRIVATE_KEY` 生成
- `custom_fields` 注入 `sis_user_id=$Canvas.user.sisSourceId` 与 `user_id=$Canvas.user.id`
- Placement `user_navigation`

使用可选 `/provisioning/` base 时，以上三个应用 URL 分别改为
`https://<站点域名>/provisioning/`、`https://<站点域名>/provisioning/api/lti/login` 和
`https://<站点域名>/provisioning/api/lti/launch`。

Key 在 root account 置 ON；测试期可临时加 `course_navigation` placement 便于点击。核对 Canvas `security.yml` 的 `lti_iss` 与 `CANVAS_LTI_ISS` 一致（缺失即 500）。

### 2. provisioning-web 配置

生产使用 `/provisioning/` 时，构建阶段设置 `APP_BASE_PATH=/provisioning/`；构建容器镜像时
传入 `--build-arg APP_BASE_PATH=/provisioning/`。Compose 对应变量为
`PROVISIONING_WEB_APP_BASE_PATH=/provisioning/`；未设置时仍构建在根路径。

`apps/provisioning-web/.env`：

| 变量 | 值 |
|---|---|
| `CANVAS_LTI_ISS` | Canvas origin，须与 `security.yml` 的 `lti_iss` 完全一致 |
| `CANVAS_LTI_CLIENT_ID` | 上述 Developer Key 的 client_id |
| `CANVAS_LTI_STATE_SECRET` | OIDC state 的 HS256 密钥，≥32 字节 base64（`openssl rand -base64 32`） |
| `CANVAS_LTI_PRIVATE_KEY` | 工具私钥 PKCS#8 PEM，base64 单行；其公钥即 key 的静态 `public_jwk` |
| `CANVAS_LTI_AUTH_URL` / `CANVAS_LTI_TOKEN_URL` / `CANVAS_LTI_JWKS_URL`（可选） | 平台端点覆盖，默认取 `CANVAS_LTI_ISS` 下的标准路径 |
| `CANVAS_LTI_FRAME_ANCESTORS`（可选） | CSP frame-ancestors 源列表，默认 `CANVAS_LTI_ISS` origin |

`APP_PUBLIC_ORIGIN` 只填写公开 origin（例如 `https://knowledge.example.edu`），不得带
`/provisioning`。Portal 将公开 URL 统一由该 origin 与构建 base 组合。Canvas OAuth
Developer Key 的回调默认注册为 `https://<portal 域名>/api/auth/canvas/callback`；使用可选
`/provisioning/` base 时注册为
`https://<站点域名>/provisioning/api/auth/canvas/callback`。Portal 通常无需单独配置回调 URL；
既有部署可继续用 `CANVAS_OAUTH_REDIRECT_URI` 显式覆盖，但必须与 Developer Key 逐字一致。
daemon 的 OOB `CANVAS_OAUTH_REDIRECT_URI` 不受影响。

密钥对生成（同时打印 base64 私钥与静态公钥 JWK）：

```sh
node -e 'import("jose").then(async ({generateKeyPair, exportJWK, exportPKCS8}) => {
  const kp = await generateKeyPair("RS256", {extractable: true});
  console.log(Buffer.from(await exportPKCS8(kp.privateKey)).toString("base64"));
  console.log(JSON.stringify({...await exportJWK(kp.publicKey), kid: "main", alg: "RS256", use: "sig"}));
})'
```

### 3. 部署要点

- 四个必填变量任一缺失时，构建 base 内的 `api/lti/*` 三条路由返回 404（与 web handoff 门控一致）。
- `APP_PUBLIC_ORIGIN` 必须与教师浏览器实际访问的 origin 完全一致（反代不得改写对外域名/协议）：所有写请求会校验 `Origin` 头与该值一致，缺失或不一致一律 403 `ORIGIN_REJECTED`，配置漂移表现为「页面能看、所有操作被拒」。
- 会话 TTL 7 天；生产 cookie 为 CHIPS（`SameSite=None; Secure; Partitioned`）。
- 登录唯一来自 LTI launch：Canvas OAuth callback 只把凭证绑定到请求携带的 LTI 会话（校验 `canvas_user_id` 与 email），不下发 Set-Cookie；仅请求完全无会话 cookie 时才建立顶层（非分区）会话作为第一方逃逸。见 [ADR 0009](../adr/0009-oauth-credential-collection-only.md)。
- 平台 token 端点仅为库 schema 必填，launch 流程不使用。
- 工具 JWKS 端点用于诊断与密钥轮换；Canvas dev key 使用静态公钥。
- 前置反代不得输出 `X-Frame-Options: DENY`（与上文一致）。
- 实例兼容性可先用本地探针脚本验证：`apps/provisioning-web/scripts/lti-canvas-probe.mjs`（login/launch/JWKS 全链路 + claims 对照，含 legacy deployment 字段场景）。

## 验证清单

### Portal（自建 LTI 登录 + OAuth 凭证采集）

1. Canvas user navigation 点入 → 落在 `/courses`；`portal_sessions` 最新行 `canvas_user_id` = Canvas 数字 id（custom `user_id` claim）。
2. 课程中心「连接 Canvas / 重新连接」→ Canvas 授权后回到 `/courses`：`portal_oauth_transactions` 最新行 `session_id` = 当前 LTI 会话，且 `portal_sessions` 未新增/替换（绑定不建会话）。
3. 授权确认后课程列表、grant 与 `tokens` 行正常；凭证失效时 409 reconnect 可用。
4. 顶层直接访问 `/courses`（无会话）→ 显示「登录已失效」提示，不自动跳 OAuth；点「连接 Canvas 凭证」在无 cookie 时可完成连接（Safari/Firefox 第一方逃逸）。
5. 回调时 Canvas 登录身份与门户会话不一致 → 失败关闭 `/?error=canvas_identity_mismatch`，凭证未入库；会话 cookie 存在但不可解析 → `/?error=session_required`。

### web handoff（知识库 LTI 免登）

1. 未设 secret 的旧实例上访问 handoff 端点应 404；设后应返回探测中转页。
2. Canvas 课程导航点入：自动落到对应课程工作区（switch-tenant 语义）。
3. 课程外入口：落到默认（主）工作区。
4. Safari 中出现「在完整界面打开」逃逸按钮，新标签页可完成进入。
5. 名单外的用户：出现「名单尚未同步」失败页而非报错。
6. daemon sweep 日志无持续的建号/加成员失败；`ensureUser` 409 属数据异常，入 DLQ 待人工处理。

## 故障对照

| `lti_error` | 运维检查点 |
|---|---|
| `lti_misconfigured` | web 缺 `LTI_HANDOFF_SHARED_SECRET` 或 `PROVISIONING_DATABASE_URL`；只读账号权限 |
| `lti_course_unmapped` | 该课程 `grants.lti_context_id` 为空 → 确认 daemon 已部署新版本并跑过 sweep |
| `lti_membership_missing` | 名单尚未同步（Canvas 名单未拉到，或该用户无学工号而未入列）→ 查 daemon sweep 日志 |
| `lti_no_workspace` | WeKnora 账号无主工作区 → 联系 WeKnora 侧管理员 |
| `lti_provider_unavailable` | web → WeKnora 网络连通性 / WeKnora 存活 |
| `lti_ticket_used` / `lti_invalid_ticket` | 用户重复点击或超 2 分钟未完成 → 引导从 Canvas 重新进入 |

## 回滚

web 侧清掉 `LTI_HANDOFF_SHARED_SECRET` 即关闭整条 LTI 入口（404），无需回滚镜像。迁移非纯增量（含 enrollments 键变更）：回滚需还原 DDL，无生产数据时按 0004 文件头决策删 0001–0004 压缩回重建的 0000。
