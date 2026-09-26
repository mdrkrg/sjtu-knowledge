# OAuth 收敛为凭证采集 + 无会话第一方逃逸

## 背景

- [ADR 0004](0004-portal-own-lti-launch.md) 已决定 Portal 登录采用自建 LTI 1.3 launch，Canvas OAuth「保留但降级为凭证采集，不再承担登录」。
- 实现仍与决策不一致：OAuth callback 在换取 token 后调用 `establishPortalSession`，撤销旧会话、下发 Set-Cookie 并跳转课程中心（`apps/provisioning-web/src/routes/api/auth/canvas/callback.ts`）；`/courses` 的 401 也会自动跳 OAuth 登录，并带 `portal:oauth-attempt` 会话存储 guard 防重定向死循环。
- 结果登录身份出现两条来源：LTI launch 与 OAuth callback。二者对同一浏览器会话解析同一 Canvas `@current_user`，正常单会话下不会分叉，但 OAuth 无跨请求身份钉死（重新登录或 `?session_token=` 期间 code 可发给不同用户），一旦分叉会把凭证绑到错误的门户身份。
- OAuth 的凭证采集职责不可去除：授权确认、`tokens` 表（daemon sweep 与名单同步依赖）与 409 reconnect 仍由它提供。

## 决策

- **登录唯一来自 LTI launch。** OAuth callback 不再建立常规会话，也不再为该路径下发 Set-Cookie；它把换到的 Canvas 凭证绑定到请求携带的门户会话行（`portal_oauth_transactions.session_id`），保留 `intendedCourseId` 跳转与 `bootstrapAdmins`。
- **绑定前校验身份。** 仅当 Canvas profile 的 `id` 与会话 `canvas_user_id` 一致、且 email 归一后一致时才绑定；任一不符则失败关闭：warn 日志、清空 transaction 的 token 列并置 `completedAt`，跳 `/?error=canvas_identity_mismatch`。
- **带 cookie 但不可解析一律失败关闭。** 请求携带了 session cookie 却无法解析（未知 / 过期 / 同名双 jar 歧义）时，不当作无 cookie 逃逸，跳 `/?error=session_required`。为此 `session.ts` 增加带原因的解析 `resolvePortalSessionOutcome`（`resolvePortalSession` 保持不变，收敛为 `null`）。
- **无 cookie 时保留顶层第一方逃逸。** 仅当请求**完全没有会话 cookie** 时，才沿用 `establishPortalSession(..., { partitioned: false })` 建立顶级（非分区）会话并下发 cookie。这是 Safari（不支持 CHIPS）、Firefox（拦截第三方 Cookie）用户在没有新标签页 placement 时唯一的可用路径。
- **入口与课程中心 UI 同步收敛。** 首页非嵌入态移除「使用 Canvas 登录」入口，改为「请从 Canvas 侧边栏进入」；`/courses` 的 401 不再自动跳 OAuth，统一 `setSessionLost(true)`，保留 reconnect / 首次连接 / 重新授权链接与嵌入态「在新标签页中继续操作」。
- **`CANVAS_OAUTH_*` 仍为必需配置。**

## Considered Options

- **严格 LTI-only + `windowTarget: "_blank"`**：callback 无会话直接 `/?error=session_required`；`/api/lti/launch` 按 `Sec-Fetch-Dest !== "iframe"` 决定 `partitioned`；Canvas dev key 给所有入口加 `_blank`。否决：
  - Canvas placement 是 per-type 哈希，同一 dev key 不能同时挂 iframe 与 `_blank` 两个 user_navigation placement，套用 `_blank` 会丢掉全部内嵌 UX；
  - 纯 LTI-only 且无新标签页 placement 时，Safari/Firefox 用户完全不可用；
  - e2e 需改为先 LTI launch 或 harness seed session，改动面显著更大。
- **继续让 OAuth 承担顶层登录**：即本 ADR 收敛前的现状，与 ADR 0004 冲突，且保留 OAuth/LTI 身份分叉面。否决。

## Consequences

- 顶层直接访问 Portal 不再自动登录；必须从 Canvas 进入，或先经课程中心 401 清 cookie 后点「连接 Canvas 凭证」走无会话逃逸。
- OAuth callback 的「有会话」路径不再写 Set-Cookie；`oauth.transaction_linked` 日志以 `boundToExistingSession` 区分绑定与逃逸。
- 顶层 OAuth 在严格意义上仍会建会话（仅逃逸路径），OAuth 未彻底「去登录」；边界即上述「完全无 cookie」条件。
- Canvas 侧无需新增 `_blank` placement；dev key 维持内嵌 user navigation。
- 风险：逃逸绑定依赖 Canvas→portal 重定向时分区 cookie 仍被携带（CHIPS 语义）。e2e 全在 127.0.0.1 同站，不覆盖真第三方场景，需远端验证。
- 契约测试钉住三分支：绑定成功（无 Set-Cookie、`sessionId` 正确）、身份不匹配失败、无 cookie 逃逸；e2e 新增 T4.6 断言绑定不新建/替换 `portal_sessions`。
