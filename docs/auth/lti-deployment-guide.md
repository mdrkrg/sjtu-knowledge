# LTI 免登进入：部署侧配置指南

面向运维的上线操作手册。设计背景见 `lti-handoff-design.md`，WeKnora 侧行为见 `lti-handoff-weknora-side.md`，Portal 自建 LTI 登录见 `portal-lti-launch-design.md`。

## 上线步骤：学生课程工具

以下示例使用公开前缀 `/knowledge/provisioning/` 和 `/knowledge/weknora/`。请替换成实际 HTTPS 地址。学生进入原生工作区不需要部署 `apps/web`。教师登录、教师 OAuth 授权和学生课程工具使用不同的 Developer Key。

### 1. 确认供给已就绪

- 执行 `pnpm --filter @sjtu-knowledge/provisioning-core run db:migrate`；Portal 与 daemon 指向同一 provisioning `DATABASE_URL`。WeKnora 使用自己的数据库和迁移，不读 provisioning 库或 API。本文配套的 WeKnora 版本**只支持空库新装**。
- 选一门试点课，在 provisioning 库检查 `SELECT course_id, tenant_id, lti_context_id FROM grants WHERE course_id = $1`。两个映射字段均应非空。在目标空间核对测试学生账号和活跃成员资格，而不是仅确认知识库存在。
- `lti_context_id` 为空时，检查教师 OAuth key 的课程读取 scope 和 `allow_includes`，再运行 daemon 正常的开通或名单刷新流程。不要从课程号推算 context。权限列表见[供给服务 API 参考](../provisioning-service/api-reference.md)。

#### 检查 daemon 和名单

daemon 无 LTI 专属配置：建号与加成员复用现有平台 API key（需含 `system_users_manage` 与 `manage_members` 能力，无新增凭证）。部署后等待一轮 sweep，确认：

- `grants.lti_context_id` 已回填（Canvas 课程接口 `include[]=lti_context_id`）；
- 日志中出现 `ensureUser`（合成邮箱）与加成员成功记录（名单内学生）；
- Canvas 侧课程级 `read_sis` 未被实例覆写关闭且用户有 SIS pseudonym：教师/学生行的学工号在 enrollment 的嵌套 `user.sis_user_id` 返回（`include[]=sis_user_id` 不是可见性开关，真正判定是课程级 `read_sis`，缺失时先核对实例覆写，见 [api-reference §1](../provisioning-service/api-reference.md)）；缺失即 fail-closed（名单 partial、教师成员 deferred、LTI 渲染「名单尚未同步」）。

#### 配置课程知识库与快速问答模型

**注册模型。** 在 WeKnora 部署目录配置 `config/builtin_models.yaml`，例如：

```yaml
builtin_models:
  - id: deployment-chat-default
    name: ~deepseek/deepseek-flash-latest
    type: KnowledgeQA
    source: remote
    is_default: true
    status: active
    parameters:
      provider: openrouter
      base_url: https://openrouter.ai/api/v1
      api_key: ${DEFAULT_CHAT_API_KEY}

  - id: deployment-embedding-default
    name: qwen/qwen3-embedding-8b
    type: Embedding
    source: remote
    is_default: true
    status: active
    parameters:
      provider: openrouter
      base_url: https://openrouter.ai/api/v1
      api_key: ${DEFAULT_MODEL_API_KEY}
      embedding_parameters:
        dimension: 4096
        truncate_prompt_tokens: 0

  - id: deployment-rerank-default
    name: qwen/qwen3-reranker-8b
    type: Rerank
    source: remote
    is_default: true
    status: active
    parameters:
      provider: openrouter
      base_url: https://openrouter.ai/api/v1
      api_key: ${DEFAULT_MODEL_API_KEY}
```

在 WeKnora App 的环境中设置 `DEFAULT_CHAT_API_KEY` 和 `DEFAULT_MODEL_API_KEY`。

**绑定新建课程知识库。** 在 daemon 环境中设置 `WEKNORA_KB_EMBEDDING_MODEL_ID=deployment-embedding-default` 和 `WEKNORA_KB_SUMMARY_MODEL_ID=deployment-chat-default`。这不会更新已有知识库。

**配置快速问答。** 编辑完整的 `config/builtin_agents.yaml`，找到 `id: builtin-quick-answer`，在它已有的 `config:` 下加 `model_id: deployment-chat-default`。

App 容器启动前，将两个文件只读挂载到 Compose 的 `app` 服务：

```yaml
services:
  app:
    volumes:
      - ./config/builtin_models.yaml:/app/config/builtin_models.yaml:ro
      - ./config/builtin_agents.yaml:/app/config/builtin_agents.yaml:ro
```

### 2. 注册与启用

#### 在 Canvas 注册学生课程工具

- 新建 LTI 1.3 Developer Key，placement 选 `course_navigation`。在自定义参数中设置 `sis_user_id=$Canvas.user.sisSourceId`，让 WeKnora 能按学工号查找学生账号。
- 在 WeKnora 的公开 HTTPS 前缀下注册三个地址：登录发起地址为 `/lti/login_initiations`，launch 回调为 `/lti/launch`，工具公钥为 `/.well-known/jwks.json`。三个地址都要带部署前缀。

#### 在 WeKnora 配置 Canvas 平台

- `LTI_CLIENT_ID` 填学生工具的 client ID。`LTI_ISSUER` 必须与 Canvas 签发的 `iss` 逐字一致；自建 Canvas 可核对 `security.yml` 中的 `lti_iss`。
- `LTI_AUTH_URL` 和 `LTI_JWKS_URL` 分别填 Canvas 的 HTTPS 授权地址和平台公钥地址。`LTI_LAUNCH_URL` 填上一步在 Canvas 登记的 WeKnora 回调地址。
- 如需限制安装范围，把允许的 deployment ID 写成 JSON 字符串数组，填入 `LTI_DEPLOYMENT_IDS`。只有精确匹配的安装才能进入；`[]` 拒绝所有安装，格式错误会阻止启动。留空则不检查 deployment ID，包括 launch 未携带该字段的情况。按课程试点只需供给试点课程，不必逐课调整此项。

#### 配置 WeKnora 与 Portal 之间的交接

- 在 WeKnora 设置 `LTI_HANDOFF_URL`，指向浏览器可访问的固定 Portal 地址，例如 `https://knowledge.example.edu/knowledge/provisioning/api/course-entry/handoff`。
- 为 `LTI_STATE_SECRET` 和 `LTI_HANDOFF_SHARED_SECRET` 分别生成随机密钥，每个至少 32 字节。所有 WeKnora 副本使用同一组值；只有 `LTI_HANDOFF_SHARED_SECRET` 需要与 Portal 共享。
- 在 Portal 设置两个地址：`WEKNORA_BASE_URL` 供服务端换票，填后端根地址，不含 `/api/v1`；`WEKNORA_FRONTEND_URL` 供浏览器跳转，填带部署前缀的公开 HTTPS 地址，不能用容器名。

### 3. 检查反代与浏览器边界

- 对外示例：Portal 的 `APP_PUBLIC_ORIGIN=https://knowledge.example.edu` **不带路径**，构建时设 `APP_BASE_PATH=/knowledge/provisioning/`（Compose 用 `PROVISIONING_WEB_APP_BASE_PATH`）。反代向 Portal **保留**完整 URI；向 WeKnora Compose Nginx **剥离** `/knowledge/weknora` 前缀。SPA 与 `/lti/` 在浏览器看来必须同源。
- `LTI_FRAME_ANCESTORS` 只设实际 Canvas HTTPS origin；这一嵌入方式针对 Compose Nginx，不放宽 Go 静态托管。外层代理不要再叠加会阻止嵌入的 `X-Frame-Options`。保留 `Origin`、`Cookie`、`Set-Cookie`，访问日志不要记录票据查询串、请求正文或重定向值。
- 在 WeKnora 容器内检查 Canvas 域名解析和 TLS 信任链，按[两个方向的 JWKS](lti-handoff-weknora-side.md#两个方向的-jwks)分别配置工具公钥和平台缓存。上述服务均就绪后，再设 `LTI_ENABLE=true` 并在 Canvas 开放学生入口。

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
如用 `CANVAS_OAUTH_REDIRECT_URI` 显式覆盖，须与 Developer Key 登记的回调地址逐字一致。
daemon 的 OOB `CANVAS_OAUTH_REDIRECT_URI` 不受影响。

教师凭据采集使用单独的 **API OAuth Developer Key**。若启用 `require_scopes`，在 Canvas key 上放行 Portal、daemon 与文件连接器所需的只读 scope，并让 Portal 和 daemon 的客户端配置及 `VAULT_ENCRYPTION_KEY` 一致。具体权限见[供给 API 参考](../provisioning-service/api-reference.md)。

密钥对生成（同时打印 base64 私钥与静态公钥 JWK）：

```sh
node -e 'import("jose").then(async ({generateKeyPair, exportJWK, exportPKCS8}) => {
  const kp = await generateKeyPair("RS256", {extractable: true});
  console.log(Buffer.from(await exportPKCS8(kp.privateKey)).toString("base64"));
  console.log(JSON.stringify({...await exportJWK(kp.publicKey), kid: "main", alg: "RS256", use: "sig"}));
})'
```

### 3. 部署要点

- 四个必填变量任一缺失时，构建 base 内的 `api/lti/*` 三条路由返回 404（与学生 Portal handoff 的配置错误 503 不同）。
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

### 用两门课验收学生入口

1. 用同一学生从 Canvas 课程 A 再进 B。两次 `/api/v1/auth/me` 和首条知识库请求都应指向各自课程；在 B 刷新令牌后仍应留在 B。只看页面标题或 HTTP `200` 不足以验证落点。
2. 在隔离测试浏览器打开尚未领用的完成地址：不能登录，也不能烧掉原码。原浏览器应能完成一次，之后重放失败。不要把完成地址写入报告。若嵌入页禁用了必要存储，**从 Canvas 重新发起顶层登录**，不是复制回跳地址。
3. 在隔离库暂停一名测试学生的目标空间成员资格：即使 Portal 返回 `303`，WeKnora 也应拒绝签发，不发知识库请求。恢复资格后从课程菜单重新进入。
4. 若还要验收内容可用性，另查数据源同步结果、文件解析和索引状态，最后用已知内容检索。同步成功只证明文件已导入；回环 HTTPS 验收也不替代正式域名下的 iframe 验收。

## 按失败位置排障

| 观测位置 | 优先核对 |
|---|---|
| Canvas 教师 OAuth 报 `invalid_client` 或 redirect URI 不匹配 | 检查 **API OAuth** Key 是否在正确账号启用，以及公开回调的协议、域名和前缀；不要更换学生 LTI key。若能授权但同步报 `Insufficient scopes`，按[恢复手册](../provisioning-service/recovery-playbook.md)修正 scopes 后请教师重新授权，refresh 不扩权。 |
| WeKnora `/lti/launch` 返回 `401`、`403` 或 `409` | `401` 查 state、签名、issuer、audience 和平台公钥；`403` 区分浏览器绑定与供给账号；`409` 是同一 launch 重复出票。不要重放原 POST。 |
| Portal `/api/course-entry/handoff` 返回 `503` | 检查 Portal 的共享密钥是否已配置，以及 WeKnora 后端和前端地址是否有效。此时票据尚未兑换。 |
| Portal `/api/course-entry/handoff` 返回 `404` | 已兑换票据，但按可信 context 查不到有效工作区映射。检查该课程的 grant。 |
| 同一 Portal 路由返回 `502` 或 `410` | `502` 查数据库、后端连通性、两端共享密钥及响应契约；`410` 表示票或 route 不可再用，从菜单重新发起。 |
| Portal 已 `303`，WeKnora `/lti/course/finish` 失败 | `403` 查同源 `Origin`、绑定 cookie、账号和成员；`410` 表示没有可由当前浏览器领用的码。若 finish 成功而 SPA 拒绝落盘，核对 `/auth/me` 的用户和租户，不要退回默认空间。 |

**停用学生入口：**在 Canvas 关闭学生课程工具，不要清空共享密钥。教师 LTI 登录和 OAuth 授权不受影响。

**回退镜像：**后端、SPA 和 Portal 应一起回退；数据库恢复到与回退版本匹配的快照，不要让旧镜像连接按新版本初始化的 WeKnora 数据库。

## 附：独立 Web 部署维护

本节适用于部署 `apps/web` 并使用其 handoff 的环境。该接口要求后端支持 `POST /lti/tickets/redeem`；以下只读数据库角色供 Web 查询课程映射。

### provisioning 库只读角色

```sql
CREATE ROLE web_lti_readonly LOGIN PASSWORD '<密码>';
GRANT CONNECT ON DATABASE provisioning TO web_lti_readonly;
GRANT USAGE ON SCHEMA public TO web_lti_readonly;
GRANT SELECT ON grants TO web_lti_readonly;
```

只授 `grants` 的 SELECT，杜绝误写。

### Web 配置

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

### 独立 Web 与 Portal 的反向代理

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

### Web handoff 验证

1. Web 未配置 `LTI_HANDOFF_SHARED_SECRET` 时，handoff 应返回 404；配置后，携带票据访问应返回 cookie 探测页。
2. Canvas 课程导航点入：自动落到对应课程工作区（switch-tenant 语义）。
3. 课程外入口：落到默认（主）工作区。
4. Safari 中出现「在完整界面打开」逃逸按钮，新标签页可完成进入。
5. 名单外的用户：出现「名单尚未同步」失败页而非报错。
6. daemon sweep 日志无持续的建号/加成员失败；`ensureUser` 409 属数据异常，入 DLQ 待人工处理。

### Web 故障对照

| `lti_error` | 运维检查点 |
|---|---|
| `lti_misconfigured` | web 缺 `LTI_HANDOFF_SHARED_SECRET` 或 `PROVISIONING_DATABASE_URL`；只读账号权限 |
| `lti_course_unmapped` | 该课程 `grants.lti_context_id` 为空 → 确认 daemon 已部署新版本并跑过 sweep |
| `lti_membership_missing` | 名单尚未同步（Canvas 名单未拉到，或该用户无学工号而未入列）→ 查 daemon sweep 日志 |
| `lti_no_workspace` | WeKnora 账号无主工作区 → 联系 WeKnora 侧管理员 |
| `lti_provider_unavailable` | web → WeKnora 网络连通性 / WeKnora 存活 |
| `lti_ticket_used` / `lti_invalid_ticket` | 用户重复点击或超 2 分钟未完成 → 引导从 Canvas 重新进入 |
