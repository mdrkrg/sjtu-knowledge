# 文档索引

本目录按领域分类存放设计规格、部署与运维手册、架构决策。领域术语见根目录 `CONTEXT.md`。

## 约定

- 目录按归属划分：全库决策归 `adr/`，跨服务平台类归 `platform/`，其余按应用/包归入 `auth/`、`provisioning-service/`、`weknora/`、`web/`。
- 文档间引用使用相对路径的 markdown 链接；纯命名某个规格/条款时保留文件名，不做链接。

## adr/ — 架构决策

| 文档 | 决策 |
|---|---|
| [`0001-independent-provisioning-portal.md`](adr/0001-independent-provisioning-portal.md) | Provisioning Portal 独立部署、与 daemon 共享数据库 |
| [`0002-unified-provisioning-course-views.md`](adr/0002-unified-provisioning-course-views.md) | 教师端统一课程中心视图 |
| [`0003-lti-sis-identity-key.md`](adr/0003-lti-sis-identity-key.md) | LTI 身份键采用 `sis_user_id` |
| [`0004-portal-own-lti-launch.md`](adr/0004-portal-own-lti-launch.md) | Portal 自建 LTI 1.3 launch |
| [`0005-provisioning-entity-retries.md`](adr/0005-provisioning-entity-retries.md) | 课程管理副作用重试归属实体行 |
| [`0006-provisioning-create-idempotency.md`](adr/0006-provisioning-create-idempotency.md) | 供给 create 采用按名 find-or-create（已被 0010 取代） |
| [`0007-daemon-owned-dlq-replay.md`](adr/0007-daemon-owned-dlq-replay.md) | DLQ 重放归属 daemon watch（Portal 只读） |
| [`0008-hermetic-merge-gate.md`](adr/0008-hermetic-merge-gate.md) | 以 Hermetic/Database 受控测试作为合并门禁 |
| [`0009-oauth-credential-collection-only.md`](adr/0009-oauth-credential-collection-only.md) | OAuth 收敛为凭证采集，登录唯一来自 LTI，仅无 cookie 时保留顶层逃逸 |
| [`0010-provisioning-resource-external-id.md`](adr/0010-provisioning-resource-external-id.md) | 供给资源身份采用 WeKnora 通用 `external_id`，名称 / SIS / description / owner 退出身份判定 |
| [`0011-native-course-entry.md`](adr/0011-native-course-entry.md) | Canvas 学生课程入口选型 |
| [`0012-shared-canvas-authorization.md`](adr/0012-shared-canvas-authorization.md) | Portal、daemon 与 WeKnora 共用一份 Canvas 教师授权并按需刷新 |

## platform/ — 全库构建与 CI（跨应用）

| 文档 | 职责 |
|---|---|
| [`ci-container-build-spec.md`](platform/ci-container-build-spec.md) | Change-aware CI、release gate、容器构建与镜像发布（非 root 运行；CI 止于发布，部署人工） |

## auth/ — 身份与登录

| 文档 | 职责 |
|---|---|
| [`canvas-lti-overview.md`](auth/canvas-lti-overview.md) | Canvas LTI 免登全链路概览与文档入口 |
| [`lti-handoff-design.md`](auth/lti-handoff-design.md) | 原生学生课程入口与独立 Web 入口的职责边界 |
| [`lti-handoff-weknora-side.md`](auth/lti-handoff-weknora-side.md) | 原生课程请求顺序、浏览器绑定、一次性完成码与双向 JWKS |
| [`portal-lti-launch-design.md`](auth/portal-lti-launch-design.md) | Portal 自建 LTI 登录设计 |
| [`lti-deployment-guide.md`](auth/lti-deployment-guide.md) | 学生与教师工具注册、反代配置、双课程验收、分阶段排障与回退 |
| [`oauth-login-spec.md`](auth/oauth-login-spec.md) | OAuth/OIDC 登录规格 |

## provisioning-service/ — 课程供给

| 文档 | 职责 |
|---|---|
| [`unified-course-center-spec.md`](provisioning-service/unified-course-center-spec.md) | 统一课程中心规格 |
| [`portal-styling.md`](provisioning-service/portal-styling.md) | Portal Panda 样式所有权、紧凑布局与验收 |
| [Portal 操作说明](../apps/provisioning-web/src/features/guide/README.md) | 状态驱动的课程帮助产品规格 |
| [`course-management-spec.md`](provisioning-service/course-management-spec.md) | 教师撤销、暂停与接替能力规格 |
| [`db-schema.md`](provisioning-service/db-schema.md) | Provisioning 数据库结构与字段语义 |
| [`api-reference.md`](provisioning-service/api-reference.md) | Canvas 与 WeKnora 端点及配置参考 |
| [`recovery-playbook.md`](provisioning-service/recovery-playbook.md) | 供给失败恢复运维手册 |
| [`known-gaps.md`](provisioning-service/known-gaps.md) | 已知边界与暂不处理项 |

## web/ — 知识库 Web 应用（`apps/web`）

| 文档 | 职责 |
|---|---|
| [`workspace-isolation-boundaries.md`](web/workspace-isolation-boundaries.md) | Workspace 切换与租户隔离边界（跨领域） |

### conversation/ — 会话与消息

| 文档 | 职责 |
|---|---|
| [`session-management-repair-spec.md`](web/conversation/session-management-repair-spec.md) | 浏览器身份与用户级会话管理修复 |
| [`session-fork-history-deletion-spec.md`](web/conversation/session-fork-history-deletion-spec.md) | Session Fork 与历史会话永久删除 |
| [`temporary-session-draft-spec.md`](web/conversation/temporary-session-draft-spec.md) | 临时新对话与删除竞态修复 |
| [`assistant-markdown-streaming-spec.md`](web/conversation/assistant-markdown-streaming-spec.md) | AI 回复 Markdown 渲染与流式加载态 |

### retrieval/ — 检索与引用

| 文档 | 职责 |
|---|---|
| [`reference-highlight-spec.md`](web/retrieval/reference-highlight-spec.md) | Retrieval Citations（v0.9.0）引用解析与版本化高亮协议 |
| [`retrieval-image-rewrite-spec.md`](web/retrieval/retrieval-image-rewrite-spec.md) | 检索 Chunk 图片路径重写与可引用范围映射 |
| [`file-pane-retrieval-selection-spec.md`](web/retrieval/file-pane-retrieval-selection-spec.md) | 文件面板多文档检索选择（部分条款被 [`unified-file-lifecycle-spec.md`](web/knowledge/unified-file-lifecycle-spec.md) 取代） |

### knowledge/ — 知识库与文件

| 文档 | 职责 |
|---|---|
| [`unified-file-lifecycle-spec.md`](web/knowledge/unified-file-lifecycle-spec.md) | 统一文件上传、状态与检索选择生命周期 |
| [`knowledge-file-upload-spec.md`](web/knowledge/knowledge-file-upload-spec.md) | KB 文件上传与解析状态（部分条款被 [`unified-file-lifecycle-spec.md`](web/knowledge/unified-file-lifecycle-spec.md) 取代） |
| [`knowledge-board-spec.md`](web/knowledge/knowledge-board-spec.md) | Workspace 内个人知识卡片 |
| [`tenant-knowledge-base-management-spec.md`](web/knowledge/tenant-knowledge-base-management-spec.md) | WeKnora 租户与知识库前端管理 |
| [`canvas-datasource-sync-spec.md`](web/knowledge/canvas-datasource-sync-spec.md) | 同步 Canvas 数据源 |

### platform/ — Web 平台与可观测性

| 文档 | 职责 |
|---|---|
| [`backend-logging-spec.md`](web/platform/backend-logging-spec.md) | 后端结构化日志与检索引用可观测性 |
| [`application-hardening-maintainability-spec.md`](web/platform/application-hardening-maintainability-spec.md) | 应用加固与可维护性改造 |
| [`web-responsive-webview-compatibility-spec.md`](web/platform/web-responsive-webview-compatibility-spec.md) | 响应式与 WebView 兼容性 |

## weknora/ — WeKnora SDK

| 文档 | 职责 |
|---|---|
| [`auth-guide.md`](weknora/auth-guide.md) | 通过 weknora-sdk 进行登录鉴权 |
| [`datasource-lookup-sync-sdk-spec.md`](weknora/datasource-lookup-sync-sdk-spec.md) | SDK DataSource 查找与同步规格 |
