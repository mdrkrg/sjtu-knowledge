# LTI 免登进入：部署侧配置指南

面向运维的上线操作手册。设计背景见 `lti-handoff-design.md`，WeKnora 侧行为见 `lti-handoff-weknora-side.md`。

## 开关一览

LTI 全部能力由环境变量门控，未设置即关闭，可灰度上线：

| 组件 | 变量 | 未设置时 |
|---|---|---|
| web | `LTI_HANDOFF_SHARED_SECRET` | handoff 端点 404，LTI 入口关闭 |
| web | `PROVISIONING_DATABASE_URL` | handoff 报 `lti_misconfigured` |
| daemon | `LTI_REGISTRATION_ID`（正整数） | 绑定推送禁用，其余 sweep 行为不变 |

## 上线步骤

### 1. 数据库迁移（增量，不动现存数据）

- provisioning 库：执行一次 `pnpm --filter @sjtu-knowledge/provisioning-core run db:migrate`，应用 `0004_lti_routing.sql`（`grants.lti_context_id` 可空列 + 唯一索引、`enrollments.lti_binding_pushed_at` 可空列）。幂等，可先迁后部署。
- web 库：无 schema 变更，compose 的 `web-migrate` 照常自动执行。

### 2. provisioning 库只读角色（供 web 课程路由）

```sql
CREATE ROLE web_lti_readonly LOGIN PASSWORD '<密码>';
GRANT CONNECT ON DATABASE provisioning TO web_lti_readonly;
GRANT USAGE ON SCHEMA public TO web_lti_readonly;
GRANT SELECT ON grants TO web_lti_readonly;
```

只授 `grants` 的 SELECT，杜绝误写。

### 3. daemon 配置与先行部署

在 daemon 环境中设置：

| 变量 | 值 |
|---|---|
| `LTI_REGISTRATION_ID` | WeKnora `lti_registrations` 注册行主键 |

绑定推送复用现有平台 API key，该 key 需含 `manage_members` 能力（无新增凭证）。部署后等待一轮 sweep，确认：

- `grants.lti_context_id` 已回填（Canvas 课程接口 `include[]=lti_context_id`）；
- 日志中出现绑定推送成功记录（学工号非空的学生）。

### 4. WeKnora 侧核对（工具方）

- `LTI_ENABLE=true`；
- `LTI_HANDOFF_URL` 指向 web 的 handoff 端点：`https://<web 域名>/api/auth/lti/handoff`；
- `LTI_HANDOFF_SHARED_SECRET` 与 web 侧**同值成对**；
- `LTI_FRAME_ANCESTORS` 包含 Canvas origin；
- 注册行（iss / client_id / JWKS 等）已 SQL 写入；需启用学工号目录绑定时，注册行 `directory_claim` 列配置为 Canvas 自定义注入的 claim 键名。

### 5. web 配置与最后部署

`apps/web/.env`（compose 部署经 `env_file` 注入）：

| 变量 | 值 |
|---|---|
| `LTI_HANDOFF_SHARED_SECRET` | 与 WeKnora 同值 |
| `PROVISIONING_DATABASE_URL` | `postgresql://web_lti_readonly:<密码>@<provisioning 库地址>:5432/provisioning` |
| `SESSION_COOKIE_SAMESITE`（可选） | 仅本地调试用；生产保持默认 |

网络注意：provisioning-db 默认只发布在宿主机 `127.0.0.1:5432`，web 容器需可达（host gateway 或共享 compose 网络）。

### 6. 反向代理

- web 前置反代不得对页面输出 `X-Frame-Options: DENY`；
- Canvas origin 需允许嵌入 web（iframe 宿主）。

### 7. 会话 cookie 行为变化（无需操作）

生产环境会话 cookie 由 `SameSite=Lax` 变为 `SameSite=None; Secure; Partitioned`。既有已登录用户的旧 cookie 在第一方上下文仍有效，**不强制登出、无需清会话表**；仅 iframe 内使用需从 Canvas 入口重新登录一次以取得分区 cookie。

## 验证清单

1. 未设 secret 的旧实例上访问 handoff 端点应 404；设后应返回探测中转页。
2. Canvas 课程导航点入：自动落到对应课程工作区（switch-tenant 语义）。
3. 课程外入口：落到默认（主）工作区。
4. Safari 中出现「在完整界面打开」逃逸按钮，新标签页可完成进入。
5. 名单外的用户：出现「名单尚未同步」失败页而非报错。
6. daemon 日志无持续的绑定推送失败。

## 故障对照

| `lti_error` | 运维检查点 |
|---|---|
| `lti_misconfigured` | web 缺 `LTI_HANDOFF_SHARED_SECRET` 或 `PROVISIONING_DATABASE_URL`；只读账号权限 |
| `lti_course_unmapped` | 该课程 `grants.lti_context_id` 为空 → 确认 daemon 已部署新版本并跑过 sweep |
| `lti_membership_missing` | 名单未同步或绑定推送失败 → 查 daemon sweep 日志 |
| `lti_no_workspace` | WeKnora 账号无主工作区 → 联系 WeKnora 侧管理员 |
| `lti_provider_unavailable` | web → WeKnora 网络连通性 / WeKnora 存活 |
| `lti_ticket_used` / `lti_invalid_ticket` | 用户重复点击或超 2 分钟未完成 → 引导从 Canvas 重新进入 |

## 回滚

web 侧清掉 `LTI_HANDOFF_SHARED_SECRET` 即关闭整条 LTI 入口（404），无需回滚镜像；daemon 清掉 `LTI_REGISTRATION_ID` 即停止绑定推送。数据库迁移为纯增量列，旧版本代码忽略新列，无需回滚 DDL。
