# LTI e2e 用例速览

本文速览本地 e2e 用例：怎么跑、每个用例测什么；远端真环境用例（真 iframe、真 Canvas 等）延后，不在本仓库。

## 运行

```sh
just e2e-browsers   # 首次：安装 chromium
just test-e2e       # docker 或 podman compose 可用；自动起 test PG + fake + web dev server
LTI_E2E_SUBPATH=1 just test-e2e  # 同一套 LTI 用例，但 web=/web、portal=/provisioning
pnpm --filter @sjtu-knowledge/e2e run test:fakes   # fake 与 harness 契约（无需 docker）
```

无 docker 时 harness 自动回退 `podman compose`（`LTI_E2E_COMPOSE_COMMAND` 可指定自定义 argv）。

### 用预构建镜像跑（image mode，子集）

```sh
LTI_E2E_APP_MODE=image \
LTI_E2E_WEB_IMAGE=registry-git.sjtu.edu.cn/nimo/knowledge/sjtu-knowledge/web:<tag> \
LTI_E2E_PORTAL_IMAGE=registry-git.sjtu.edu.cn/nimo/knowledge/sjtu-knowledge/provisioning-web:<tag> \
LTI_E2E_DAEMON_IMAGE=registry-git.sjtu.edu.cn/nimo/knowledge/sjtu-knowledge/provisioning-daemon:<tag> \
just test-e2e-images
```

镜像用 `podman`/`docker run --network host` 起（`LTI_E2E_CONTAINER_COMMAND` 覆盖），端口与 env 和源码模式一致；迁移也从镜像跑，本地包构建跳过；test PG 仍来自 `compose.dev.yaml` 的 test profile。

镜像模式只跑 `playwright.images.config.ts` 的子集：`lti-gating`、`lti-handoff` 的错误分支、`retention-cleanup`（约 12 例）。生产镜像里 Vite 已把 `process.env.NODE_ENV` 固化成 `"production"`，会强制 Secure/`__Host-` cookie 并拒绝 http Canvas；明文 http rig 因此跑不了浏览器会话与 portal OAuth，这些仍由源码模式 `just test-e2e` 覆盖。

端口基线 `4300`（`LTI_E2E_PORT_BASE` 覆盖）：web=4300、portal=4301、fake-weknora=4302、fake-canvas=4303、daemon health=4304。每次运行 drop/recreate `sjtu_knowledge_e2e` 与 `provisioning_e2e` 两个库后迁移。

## 架构

```
Playwright ──浏览器──> web (真实 dev server)
                        │ redeem / switch-tenant / auth-me / 平台 API
                        ▼
                   fake-weknora   <──平台 API── daemon（T1/T3/T6/T7 用 CLI run-once；T5 启动 watch 长驻）
provisioning-web (portal) ──OAuth/REST──> fake-canvas
两库：web e2e 库 + provisioning e2e 库（断言直查）
```

入口方式：不走 Canvas iframe，测试直接 `GET /api/auth/lti/handoff?ticket=<铸票>`；票据由 fake-weknora 的 `POST /__test/tickets` 铸造。假件未建模的请求一律 404（白名单语义）。

rig 冒烟在 global-setup 完成：web 启动后断言根路径 200、且两个 fake 尚未收到任何请求（防杂散上游流量；失败即整个 run 失败，不依赖 spec 文件顺序）。

## 用例

### T0 开关门控（specs/lti-gating.spec.ts，纯 web）

| ID | 场景 | 关键断言 |
|---|---|---|
| T0.1 | 未设 `LTI_HANDOFF_SHARED_SECRET` 启动 web（env override 重启实例） | handoff 与 cookie-probe 均 **404** |
| T0.2 | 设 secret 后第一段 | 200 探测页含 `/api/auth/lti/cookie-probe`；**无** Set-Cookie（探测阶段不开 session；fake 请求日志暂未断言） |
| T0.3 | `PROVISIONING_DATABASE_URL` 缺失 | confirm 后 `303 /?lti_error=lti_misconfigured`（AuthGate 文案「服务配置异常，请联系管理员。」） |
| T0.4 | ticket 参数缺失/重复 | `303 /?lti_error=lti_invalid_ticket` |

### T1 教师授权 + 开通（specs/teacher-provisioning.spec.ts，portal + daemon + fake ×2）

前置：`seedCanvas`（教师含学工号 + 课程）；portal 以 OAuth 自动同意进入课程中心（无 portal cookie 的第一方逃逸，见 T4.6）。

| ID | 场景 | 关键断言 |
|---|---|---|
| T1.1 | Portal Canvas OAuth 凭证连接（无会话第一方逃逸） | 落在 `/courses`，课程列表来自 fake-canvas |
| T1.2 | 对课授权确认 | `portal_consents` 出现行；`grants` 出现 pending 行 |
| T1.3 | daemon `provision-pending` 收敛 | `grants.status='active'`、`tenant_id/kb_id/ds_id` 非空、`lti_context_id` = fake-canvas 值；fake-weknora 收到建租户 + 教师建号（`<sis>@users.lti.invalid`）+ addMember(admin) |
| T1.4 | 幂等：重复收敛 | 无新租户/新成员、无 DLQ 新行 |
| T1.5 | 教师无学工号 | 名单 partial 落 `roster_sync_log`，不静默成功 |
| T1.6 | 合成 username 被既有真实用户占用 | fake 409 部分身份冲突（对齐上游 ba03be7），步骤进 DLQ、grant 置 error，不误认领 |

### T2 handoff 路由与失败语义（specs/lti-handoff.spec.ts，web + fake-weknora + provisioning 库）

前置：直写 provisioning 库一条 active grant（`lti_context_id=C1` → tenant N），或复用 T1。

| ID | 场景 | 关键断言 |
|---|---|---|
| T2.1 | 教师票 `context_id=C1` 进课 | 探测→confirm→`303 /`；fake 记录 redeem 200(C1) + switch-tenant(N)；UI 当前工作区=课程工作区；web 库有会话行 |
| T2.2 | 双课回归 | 第二门课票进入后工作区切换 |
| T2.3 | context 无 grant（含 Account opaque id 形态） | `lti_course_unmapped`「课程尚未开通知识空间。」；redeem 仍 200 |
| T2.4 | 非该租户成员（fake switch-tenant 403） | `lti_membership_missing`「名单尚未同步」；redeem 200 与 switch 403 分离 |
| T2.5 | 票据重放（同 confirm URL 二次提交） | 第二次 redeem 409 → `lti_ticket_used` |
| T2.6 | 票据过期/不存在（fake 410） | `lti_invalid_ticket` |
| T2.7 | redeem 403 `code=no_workspace`（`/__test/config` 注入） | `lti_no_workspace`「账号尚未关联知识空间」 |
| T2.8 | fake-weknora 停机/5xx | `lti_provider_unavailable` |
| T2.9 | 空 `context_id`（课程外正向路径） | 落默认租户；无 switch-tenant 调用 |
| T2.10 | 非法 confirm 路径/多 ticket | 拒绝或 `lti_invalid_ticket`（多 ticket 场景在 lti-gating 的 T0.4 覆盖） |
| T2.11 | 切换身份再次 handoff | 第二次响应清两种 jar + 发新 cookie；首个 session 行被撤销，旧 token 重放 `/api/workspaces` 得 401，新 token 得 200 |

### T3 名单 sweep 与学生（specs/roster-sweep.spec.ts，daemon `roster-sweep`）

| ID | 场景 | 关键断言 |
|---|---|---|
| T3.1 | roster sweep 入列 | `enrollments` active 且 `weknora_user_id` 非空（替代已废弃的「绑定推送」断言）；fake 收到学生建号 + addMember(viewer) |
| T3.2 | 名单内学生 handoff 正例 | 落课程工作区、身份为学生（username=学工号）、非 admin |
| T3.3 | 名单外（账号在、非成员） | `lti_membership_missing`，不进工作区 |
| T3.4 | 退课收敛 | 行置 `left`，fake 收到 removeMember |
| T3.5 | 学生全列无学工号 | 防全量误撤销：本轮不移除，`roster_sync_log` partial |

### T4 portal 自有 LTI launch（specs/portal-lti-launch.spec.ts，portal + fake-canvas LTI 面）

入口：浏览器打开 fake Canvas 的 user navigation 放置页（`/user-navigation/portal`，自动表单提交 OIDC login initiation）→ portal `/api/lti/login` 302 → fake `authorize_redirect` form_post id_token → portal `/api/lti/launch` 验签建会话 → 303 `/courses`。

| ID | 场景 | 关键断言 |
|---|---|---|
| T4.1 | launch 建会话（无 credential 分支） | `/courses` 可达且显示首次连接入口（不跳 OAuth）；`portal_sessions` 最新行 `canvas_user_id` = 数字 id（custom `user_id` claim）、`sis_user_id`/`lti_sub` 落列、display_name = name claim（fake 的 id_token **故意缺 `family_name`**，验证 patch） |
| T4.2 | legacy Canvas（login 无 deployment 字段 → 哨兵） | `?deployment=legacy` 放置页仍走通全链路 |
| T4.3 | launch + durable token（OAuth 先行授权） | 无 portal cookie 的全新浏览器上下文里走 `/api/auth/canvas/start`（无会话第一方逃逸）建立 OAuth 凭证，确认授权后（tokens 表按 email 键），再 LTI launch → 完整课程列表、无 reconnect 提示 |
| T4.4 | JWKS 端点 | `GET /api/lti/jwks` 发布工具公钥（kid=main） |
| T4.5 | 切换 Canvas 身份再次 launch | 同浏览器换 fake Canvas 登录用户后重新 launch；新 `portal_sessions` 行属于新身份，旧行已被撤销（按 id 查为空） |
| T4.6 | LTI 会话内发起 OAuth 凭证连接 | launch 建会话后走 `/api/auth/canvas/start?courseId=`，回调把凭证绑定到该会话：`portal_oauth_transactions.session_id` = 该会话且 `authorized_at` 落列；`portal_sessions` 行数与 id 不变（不新建/替换会话、不下发 Set-Cookie） |

### T5 watch 自动重放（specs/watch-loop.spec.ts，portal + daemon watch + fake ×2）

watch 是 daemon 的长驻驱动（poll/dlq/sweep 三个独立 tick 共用一个 repository 实例）。本用例覆盖 run-once 覆盖不到的「同进程失败 → 重放」闭环。启动 watch 时用短间隔（poll/dlq 1s、退避 2s），测试结束 SIGTERM 停进程。

| ID | 场景 | 关键断言 |
|---|---|---|
| T5.1 | 注入一次 `POST /api/v1/knowledge-bases` 500，watch 内首次供给失败 | 一次性注入被消费：请求日志恰好 2 次建 KB（失败首跑 + dlq 重放）；不轮询 <1s 的中间态（`error` grant、DLQ 行） |
| T5.2 | 同一 watch 进程的 dlq tick 重放该条目 | `grants.status='active'`、`tenant/kb/ds` 非空、DLQ 清空；`error` grant 只能经 dlq 置回 active（守住 claim 释放回归：同进程 pollTick claim 后 dlqTick 必须能再 claim） |
| T5.3 | 供给成功时退役陈旧条目（specs/watch-superseded-entry.spec.ts） | 预置一条未到期的 `trigger_sync` DLQ，watch 收敛后该条目被 `deleteByCourse` 清除 |
| T5.4 | 崩溃孤儿收养与 `persist_*` 重放（specs/watch-persist-recovery.spec.ts） | ①预置 `course-<id>` 租户、grant pending/映射空、无 DLQ：watch 按名收养，`tenant_id` = 预置租户，fake **未**再收 `POST /tenants`，KB/DS 建在其下并触发 sync；②grant error + 无捕获 id 的 `persist_tenant` 条目：重放同样收养收敛、无重复资源 |

fake-weknora 的 `__test/config` 支持一次性平台失败注入（`platform: {method, path, status, body, bodyMatch}`；`bodyMatch` 匹配顶层 body 字段，命中即消费）。注入器是浅合并语义：body 里出现的键才覆盖（`null` 清除），未出现的键保持原值；`auth/refresh`、`auth/me` 在注入检查之前处理，不可注入。

### T6 教师重新授权续跑 + 审计（specs/re-authorization.spec.ts，portal + daemon run-once + fake ×2）

| ID | 场景 | 关键断言 |
|---|---|---|
| T6.1 | 供给失败后教师重新授权 | grant 从 `error` 置回 `pending`；`portal_audit_events` 出现 `course.provisioning.requeue`（actor=教师）；下一次 daemon run 收敛 `active` |

### T7 保留期清理（specs/retention-cleanup.spec.ts，daemon run-once）

| ID | 场景 | 关键断言 |
|---|---|---|
| T7.1 | 跑一次 `retention-cleanup` | 超期 `left` enrollment 与超期 DLQ 被删；保留期内 `left`、`active` enrollment 与近期 DLQ 保留 |

保留期清理共 5 类删除（`left` enrollment、`roster_sync_log`、`content_sync_log`、DLQ、inactive token）；本用例只覆盖超期 `left` enrollment 与 DLQ 两类，其余三类由 daemon 单测覆盖。

### T8 purged 工作区重建（specs/purged-rebuild.spec.ts，portal + daemon watch/run-once + fake ×2）

| ID | 场景 | 关键断言 |
|---|---|---|
| T8.1 | 教师授权 → `provision-pending` → `roster-sweep` | grant `active`（tenant/kb/ds + `lti_context_id`）；教师 `course_teachers=active` 且 WeKnora `admin`；学生 `enrollments=active` 且 `viewer` |
| T8.2 | 撤销最后一份授权（409 确认后 `confirmDeletion`）→ 删除窗口内再次确认 → watch 收敛 | grant `deleting → purged`，`tenant_id/kb_id/ds_id` 全空、`lti_context_id` 保留；教师行 `revoking → revoked`；学生 `left`；fake 中同名租户消失且有 `DELETE /api/v1/tenants/*`；窗口内确认返回 `{deferred: true}`、grant 仍 `deleting`、教师行仍 `revoking`（本阶段不排队，见 known-gaps） |
| T8.3 | 教师重新授权 | 卡片提供「重新授权」且文案含「知识空间已被清除，确认后将重建」；confirm **同步**应用重建转移（`purged → pending`，映射全空，`active_sync_teacher_*` 接管为授权者）并把教师行重开为 `pending`，审计 `course.provisioning.reprovision`；`provision-pending` 重建**新**租户（同名、id 变）加回教师 `admin`；`roster-sweep` 把学生从 `left` 重新拉起为 `viewer` |

源码模式 only（portal OAuth + daemon）；镜像模式子集不含（生产镜像强制 Secure cookie）。删除收敛只在 watch 的 management 步里跑，故 T8.2 用 `startDaemonWatch`；T8.1/T8.3 用 run-once 保持确定性（避免与 watch 抢 claim）。

### T9 Portal 页面加载与成员状态（specs/portal-ui-states.spec.ts）

使用真实 Portal、专用 PostgreSQL 中的会话/授权/名单种子；不替代 LTI 会话签发用例。只有慢网用例拦截 API，其余均验证真实端点。详情相对路径 fetch 在浏览器挂载后执行，不再在 SSR 执行；保留 `[courseId]/index.tsx` 路由模块结构。

| ID | 场景 | 关键断言 |
|---|---|---|
| T9.1 | 管理员课程详情无会话 | 页面 HTTP 200、实际收到 API 401，精确显示登录失效与重试，不接受“网络异常”替代 |
| T9.2 | 有管理员会话硬导航、刷新、列表客户端导航 | 三种入口都直接显示课程诊断，无需点重试 |
| T9.3 | 教师访问管理员详情 | 真实权限检查拒绝，明确无管理员权限 |
| T9.4 | 课程 API 响应挂起后成功空列表 | 真应用根 Suspense 有可见 role=status，未完成时不显示无课，释放后才显示真实空态 |
| T9.5 | roster 历史 success 后最新 partial | 真实 repository/API 保留最新 partial 和历史成功时间；教师 JSON 不含内部诊断，管理员仍可诊断；320px 下长邮箱可局部滚动，无整页横溢 |
| T9.6 | 未同步名单及搜索空结果 | 无记录不引导调整搜索，0/1 页没有无效翻页区；提交搜索后使用搜索空态 |
| T9.7 | 390px 手机真实课程条目 | 整卡可在一屏内呈现，五类状态默认可见，无整页横向溢出，合法撤销入口保留；不锁定 Grid 实现或固定像素高度 |
| T9.8 | 课程状态与卡片操作说明，1440×900／390×844／720×360 | 页头问号解释五类状态，Esc 恢复问号焦点。卡片首先解释当前状态，不自动演示。各主题独立播放、返回及恢复示例按钮焦点，气泡在视口内且页面无横向溢出。Tab 限制焦点，Esc 返回卡片入口。真实课程 DOM／内容与 URL 保留，不新增课程、授权或 Canvas OAuth 请求 |
| T9.9 | 普通动画下暂停并退出示例 | 主按钮保持焦点且阻止重复播放；通过键盘暂停，Esc 取消当前播放，再次进入回到课程当前状态说明 |
| T9.10 | 尚无课程时的首次连接说明 | 从页级提示打开说明并主动播放连接示例；不真实连接、授权或增加课程，退出恢复入口焦点 |

其余文案、错误转换、分页/搜索与操作请求边界由路由及组件旁 vitest 覆盖。

不自动化的：Safari 逃逸、真 iframe/CHIPS 分区、真 launch 验签（WeKnora fork 职责）→ 延后到远端真环境用例。rig 全在 127.0.0.1（同站），第三方 cookie 语义（SameSite=None/Partitioned 的实际效果）不在 e2e 覆盖范围内。

## fake-weknora 面（`e2e/fakes/weknora.ts`，行为对齐 fork 源码）

- **LTI**：`POST /lti/tickets/redeem`（Bearer 共享密钥；401/400/410/409/403 `no_workspace`/`not_a_member`；consume-first + 失败退票）；`POST /api/v1/auth/switch-tenant`（成员校验 403；LoginResult 响应）。
- **平台 API**（envelope `{success,data}` + `X-API-Key`，错误走 fork ErrorHandler envelope `{success:false,error:{code,message,details}}`，数字错误码 1001/1002/1003/1005/1010）：tenants（建/查/删、**新建 201**、`GET /tenants/search` keyword LIKE + 分页、成员增删查分页，**加成员 201、重复加 409；email 缺失/格式非法 → 400 绑定错误、role 非白名单 → 400、未注册 email → 404**）、`system/admin/users/create`（**新建 201**；email+username 双标识一致才 **200-noop**，部分身份冲突 **409**，对齐上游 ba03be7（`deploy/260912` 已含同语义的 `adminCreateUserOnDuplicate`）；**响应为裸体** `{user[,generated_password]}` / `{error}`，不经 envelope；harness 侧读法见「响应体形状」）、knowledge-bases（建/删/`GET` 租户内全量列表）、datasource（创建/`GET` 按 `kb_id` 过滤列表/凭证/pause/resume/sync/logs）、`auth/me`。redeem 的 `tenant_id` 按 fork 的 `*uint64` 绑定语义校验（null/缺省 → 默认工作区；负数/非整数 → 400）；switch-tenant 按 `uint64 binding:"required"` 校验（0/缺省/负数/非整数 → 400）。未建模路径一律 404（白名单）。
- **测试端点**：`POST /__test/tickets` 铸票、`POST /__test/config` 注入失败响应、`GET /__test/state|requests`、`POST /__test/reset`。

## fake-canvas 面（`e2e/fakes/canvas.ts`）

- OAuth：`GET /login/oauth2/auth` 先校验 `client_id`（未知 → 401 `invalid_client` / `unknown client`）再自动同意回跳 code；`POST /login/oauth2/token` 先校验 `client_id` + `client_secret`（两者可经 body 或 HTTP Basic，错配 → 401 `invalid_client` + `WWW-Authenticate`），再做 authorization_code 单次使用 / refresh_token 不轮换。凭据由 `FakeCanvasOptions.clientId/clientSecret` 配置（harness 传 `E2E_CANVAS_CLIENT_ID/SECRET`）。
- REST：`users/self/profile`（含 `sis_user_id`）、`GET /api/v1/courses`（enrollments.type=teacher 供 portal 过滤；per_page/page + Link 分页，默认 10）、`GET /api/v1/courses/:id`（`include[]=lti_context_id` 直通）、`courses/:id/enrollments`（`type[]`/`include[]=email|sis_user_id`、Link 分页）、`sis_course_id:`/`sis_user_id:` 查找。已建模简化：种子的 `code` 同时充当展示 `course_code` 与 SIS id（真实 Canvas 两者独立，需要区分时扩展 seed spec）。
- 测试端点：`POST /__test/seed`（harness `seedCanvas()`）、`POST /__test/config`（切 OAuth 登录用户）、reset/state。
- **LTI 1.3 平台面**（`FakeCanvasOptions.lti`，portal 的第二把 dev key）：`GET /api/lti/security/jwks`（每实例 RSA 密钥对）；`POST/GET /api/lti/authorize_redirect`（校验 `client_id` → 签发 RS256 id_token：nonce/state 透传、`custom.user_id`/`sis_user_id`、**故意不签 `family_name`**；form_post 自动提交页）；`GET /user-navigation/portal`（放置页，`?deployment=legacy` 模拟 2023-03 前无 deployment 字段的 Canvas）。fake 契约由 `specs-smoke/fakes.spec.ts` 覆盖（含「发布 JWKS 实际可验签 id_token」断言）。

## 响应体形状（harness 侧易错点）

fork 只有一部分端点走 `{success,data}` envelope。`harness/weknora-fixture.ts` 的 `post<T>` 因此返回**原始 JSON 体**，envelope 由调用点显式声明：

| 端点 | 响应形状 | harness 读法 |
|---|---|---|
| `POST /api/v1/tenants`、`POST /api/v1/tenants/:id/members` | envelope | `post<Envelope<T>>` 后读 `payload.data.…` |
| `POST /api/v1/system/admin/users/create` | **裸体** `{user[,generated_password]}`；重复 200 亦裸体、部分冲突 409 为裸 `{error}` | `post<{user?:{id?:string}}>` 后读 `payload.user?.id` |
| `POST /lti/tickets/redeem`、`POST /api/v1/auth/switch-tenant` | 裸体（redeem 平铺字段 / LoginResult） | 直接读顶层字段 |

反例（已修）：`createWeknoraUser` 曾把裸体当 envelope 读（`payload.data?.user.id`），可选链短路后**静默**返回字符串 `"undefined"`；用该 id 铸的票 `user_id="undefined"` 在 fake redeem 命中「未知用户 → 500」，web 映射为 `lti_provider_unavailable`（T0.3 与 T2 正例、`/api/workspaces` 401 的假红）。只走 410/注入器的 T2.6–T2.8、以及用 DB 真实 `weknora_user_id` 铸票的 T3 全绿，是该 bug 的最佳指纹。新增 harness 铸票/建号读取时先核对上表。

## 断言证据口径

沿用「用户可见结果 + 一条对应证据」：UI 文案/重定向之外，配 fake 请求记录、`/__test/state`、或 provisioning 库直查（`harness/db.ts withClient`）。
