# LTI 免登进入：部署侧配置指南

面向运维的上线操作手册。设计背景见 `lti-handoff-design.md`，WeKnora 侧行为见 `lti-handoff-weknora-side.md`。

## 开关一览

LTI 全部能力由环境变量门控，未设置即关闭，可灰度上线：

| 组件 | 变量 | 未设置时 |
|---|---|---|
| web | `LTI_HANDOFF_SHARED_SECRET` | handoff 端点 404，LTI 入口关闭 |
| web | `PROVISIONING_DATABASE_URL` | handoff 报 `lti_misconfigured` |

身份键为学工号（`sis_user_id`）：WeKnora 账号邮箱 = `<sis_user_id>@users.lti.invalid`、username = 学工号，由 daemon sweep 确定性预建；launch 零建号，绑定推送与映射存储不存在。

## 上线步骤

### 1. 数据库迁移（增量，不动现存资源映射）

- provisioning 库：执行一次 `pnpm --filter @sjtu-knowledge/provisioning-core run db:migrate`，应用 `0004_lti_routing.sql`（`grants.lti_context_id` 可空列 + 唯一索引；`enrollments` 身份键改为 `student_sis_user_id`，`student_email` 转可空展示列）。幂等，可先迁后部署。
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
- Canvas 侧 `read_sis` 未被实例覆写关闭且用户有 SIS pseudonym：教师/学生行的学工号随 `include[]=sis_user_id` 返回；缺失即 fail-closed（名单 partial、教师成员 deferred、LTI 渲染「名单尚未同步」）。

### 4. WeKnora 侧核对（工具方）

- `LTI_ENABLE=true`；
- `LTI_HANDOFF_URL` 指向 web 的 handoff 端点：`https://<web 域名>/api/auth/lti/handoff`；
- `LTI_HANDOFF_SHARED_SECRET` 与 web 侧**同值成对**；
- `LTI_FRAME_ANCESTORS` 包含 Canvas origin；
- 注册行（iss / client_id / JWKS 等）已 SQL 写入；注册行 `directory_claim` 列配置为 Canvas 自定义注入的 claim 键名（身份解析必配，缺失即 launch 渲染「服务配置错误」）；
- `LTI_PLACEHOLDER_DOMAIN` 为 `users.lti.invalid`，与 daemon 侧合成邮箱域同值。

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
