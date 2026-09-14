# Portal 登录采用自建 LTI 1.3 launch（双工具架构）

## 背景

- 教师需要在 Canvas 内嵌 iframe 中进入 provisioning-web，查看并授权课程。
- 现状入口是 Canvas OAuth，假设顶级导航、会话 `SameSite=Lax`，在 iframe 中不可用。
- 若借用 WeKnora 的 launch 获取身份，会陷入死循环：
  - WeKnora launch 是 fail-closed（ADR 0003）——账号由 daemon 预建，而预建发生在授权之后。
  - 未授权教师拿不到任何身份，授权入口自身无法启动。

## 决策

- **provisioning-web 自任 LTI 1.3 工具方**：独立 Developer Key + user navigation placement。
- 登录身份直接来自 Canvas 签名的 `id_token`，与 WeKnora 账号是否存在解耦，死循环被结构性消除。
- 知识库链路（course navigation → WeKnora launch → web handoff）零改动。
- Canvas OAuth 保留，但降级为凭证采集（tokens 表 + 409 reconnect），不再承担登录。
- 选型 `@lti-tool/core`；真实 Canvas 实测结论与详细设计见 `docs/auth/portal-lti-launch-design.md`。

## Considered Options

- **WeKnora 单入口 + 教师角色感知跳转 portal**：否决。
  - WeKnora 需解释 Canvas 教师角色并感知 portal 存在，违反「roles 仅透传、fork 争取整体上游提交」的既定原则。
  - 未命中教师需新造「未解析身份」签名转发契约；现有 ticket 绑定 WeKnora user_id，不可复用。
  - 入口语义随开通状态漂移，已开通教师反而失去 portal 的 LTI 入口。
- **纯 OAuth iframe 化（不经 LTI）**：否决。
  - Canvas 导航入口必须是 LTI 工具。
  - OAuth 授权页虽可在 Canvas 自身 iframe 内同源渲染（`frame-ancestors 'self'`，源码已核实），但成不了 placement。
- **依赖 WeKnora launch 后二次转发身份**：否决，即死循环本体。

## Consequences

- Canvas 侧从单工具变为双 Developer Key（一次性 admin 成本，runbook 模板已有）。
- portal 承担一套 LTI 验签实现（`@lti-tool/core` + 一处 privacy claims patch，见设计文档）。
- WeKnora fork 零改动。
- OAuth 与 LTI 并存：LTI 管登录，OAuth 管授权确认与名单同步凭证（daemon sweep 依赖的教师 token 不受影响）。
- portal 会话身份键 v1 维持 email（privacy public 下 LTI email claim 与 OAuth profile 同源）。
  - `sis_user_id` 入会话备查；升级为授权键是演进项。
  - `canvas_user_id` 经 dev key custom field `$Canvas.user.id` 注入数字 id，与 OAuth 路径保持同一标识空间。
