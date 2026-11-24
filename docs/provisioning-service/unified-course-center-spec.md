# Provisioning Portal 统一课程中心规格

## 目标

教师在一个课程上下文中完成授权和日常管理，不再在 `/authorize` 与 `/courses` 之间切换。统一课程中心必须准确区分教师授权、课程空间、内容同步、成员同步和同步暂停，不能把任一局部成功描述为“课程已同步完成”。

本规格扩展并取代首期 Portal 需求中的独立授权页、批量授权和 Portal DLQ 调度要求；课程撤销与暂停的领域规则以 [`course-management-spec.md`](./course-management-spec.md) 为准。

## 角色与路由

### 教师课程中心

- `/courses` 是唯一 canonical route。
- `/authorize` 只做兼容重定向到 `/courses`。
- Canvas OAuth callback 返回 `/courses`。
- 教师只能查看当前 Canvas 可见课程，或与自己存在本地授权/供给关系的课程。

### 管理员课程中心

- `/admin/courses` 保持独立路由和权限模型。
- 管理员查看全部本地课程，可暂停或恢复任一符合条件的课程。
- 管理员不能替教师授权或撤销教师 consent。
- 管理员可查看内部供给诊断和只读 DLQ，但 Portal 不提供任何 DLQ 调度或执行操作。

两个角色视图共享状态组件、图标、颜色和中文文案，不共享查询范围或授权规则。

教师课程中心使用平面浅色背景和紧凑内容面；五类状态默认全部可见，以扁平状态行/网格替代嵌套状态卡。时间及危险操作不因降低视觉权重而消失。健康课程暂停为低强调直接操作，撤销入口保持可发现，最终危险确认仍高强调。该布局不改变排序或时间格式语义，也不新增筛选/折叠。

## 教师课程集合

教师课程中心展示以下集合的并集：

1. 当前 Canvas credential 可见、且教师具有 active `TeacherEnrollment` 的课程；
2. 当前教师仍有本地 Teacher Course Authorization 或 Course Provisioning 状态的课程。

课程按学期分组，最新学期优先。组内按“需处理、处理中、正常、未授权”排序。Canvas 当前不可见但本地仍存在的课程继续显示，标记“Canvas 中不可见”；教师只能撤销自己的 active authorization，不能授权、重新授权、重新同步或暂停/恢复，并应联系管理员。

Canvas credential 不可用时，页面仍展示本地课程。从未连接 Canvas 的教师（无 durable credential、也无有效临时 credential）显示“首次连接 Canvas”，提供“连接 Canvas”；已有 credential 但全部失效时显示“Canvas 连接失效”，说明未授权课程暂不可见，并提供“重新连接 Canvas”。两种提示都不得让整个课程中心崩溃或变为空白页。

## 课程卡片

每门课程独占一行或一张卡片，至少显示：

- 课程名称、课程 code、Canvas `courseId` 和学期；
- 我的授权；
- 课程空间；
- 内容同步；
- 成员同步；
- 同步控制；
- 一个状态驱动的主操作；
- 初始供给失败时可用的次级操作“重新授权”（刷新 Canvas 凭证并续跑供给）；
- 合法时可用的危险次级操作“撤销授权”。

关键状态显示最近变更或完成时间：内容同步、成员同步显示最近完成时间；授权、暂停和供给显示最近变更时间。状态必须同时使用 Lucide 图标和中文文字，颜色仅作增强，不得作为唯一信号。

### 我的授权

- 未授权；
- 权限开通中；
- 已授权；
- 撤销中。

个人授权与课程空间必须分开。共享课程可能已经有可用 Course Workspace，但当前教师仍处于“权限开通中”；此时显示“课程空间可用；你的管理员权限正在开通”。

### 课程空间

- 尚未创建；
- 创建中；
- 可用；
- 创建失败；
- 需要恢复 Canvas 连接；
- 删除中或删除失败。

“可用”只表示达到 Provisioning Acceptance：WeKnora 资源和 credential 已接受，首次异步同步已提交；不得称为内容同步或索引完成。

### 内容同步

内容同步是 WeKnora Canvas Data Source 的任务状态，与成员同步分开显示。Portal 不持有 WeKnora platform credential；daemon 将其已经读取的最新 Data Source sync log 投影到 PostgreSQL，Portal 只读该投影。

可见状态至少包括：尚未开始、运行中、成功、部分成功、失败，以及最近完成时间。“重新同步”只作用于内容同步。

### 成员同步

成员同步来自本地 roster sync log，表示 Canvas roster 健康检查与 WeKnora 成员收敛。可见状态至少包括：尚无记录、成功、部分成功、失败，以及最近完成时间。成员同步由 daemon 周期收敛，不向教师暴露 roster sweep 命令或手动重试。

成员快照响应同时保留 `latestSyncStatus`（`success | partial | failed | null`）和 `lastSuccessfulSyncAt`，两者不可互相替代。快照页与课程卡片必须保持严重度一致：partial 使用警告而非失败，即使诊断文本为空也不能隐藏结果。教师响应的 `latestError` 固定为 null，页面根据状态显示受控摘要；内部诊断仅管理员接口返回，不只是前端隐藏。

成员快照列表的「学工号」即 Canvas `sis_user_id`（LTI claim `person_sourcedid` / `custom.sis_user_id`）：教师界面使用「学工号」，管理员视图在页面说明中补一句对应关系。

空态区分已提交的搜索无结果、尚无同步记录、当前快照的在读/已离课名单为空。没有成功记录不代表 partial 从未产生成员数据。0/1 页隐藏无效翻页控件；查询页因名单变化超出范围时提供返回第一页的入口。

### 同步控制

- 运行中；
- 已暂停，并显示操作者、时间和可选原因。

Course Sync Pause 同时阻止新的内容同步与成员收敛，但不删除既有 Workspace 或内容。

## 状态驱动主操作

每门课程只显示一个主操作：

1. 未授权：`授权课程`；
2. Reauthorization State：有新鲜临时 credential 时显示 `恢复课程`，否则显示 `重新连接 Canvas`；
3. 已暂停：`恢复同步`；
4. active、未暂停、内容同步失败：`重新同步`；
5. active、健康：`暂停同步`；
6. pending 或其他处理中状态：无主操作，只显示进度；
7. 初始供给 error：无主操作，显示联系管理员和支持信息；次级操作提供 `重新授权`（刷新 Canvas 凭证并把 grant 置回 pending，由 daemon 常规轮询续跑供给）；
8. Canvas 当前不可见：无恢复、同步或暂停操作。

操作中的按钮显示 spinner，并只禁用当前课程的相关操作，不锁定整个列表。成功或失败反馈内联显示在对应课程卡片，不放在页面底部。

管理请求传输失败只表示未能确认结果，不得声称操作未生效，也不自动重放。已确认成功而随后列表刷新失败时，保留成功事实并单独提供刷新重试。会话失效时以恢复会话为主要指引，不同时显示真实无课程空态。

每种确认都展示课程名/code及操作后果：暂停阻止新的内容和成员同步但不删除已有访问、不承诺中断在途任务；恢复登记完整同步请求；重新同步仅作用于内容；撤销个人授权可能进入最后授权的永久删除二次确认。授权说明使用中文“管理员权限”“Canvas 登录凭证”；更新共用 Canvas 凭证不等于自动恢复 Canvas 端已取消的权限。

“撤销授权”始终是危险次级操作，只在当前教师 authorization 为 active 时可用。pending 或初始供给 error 时不允许直接撤销，以避免与部分创建或人工恢复并发。Canvas 当前不可见但 authorization 仍 active 时仍允许撤销 consent。

## 单课程授权

统一课程中心不提供批量 checkbox 或批量授权。教师逐门授权，每门 consent 独立、幂等。

点击 `授权课程` 先打开组件库 Dialog，不立即写入授权。Dialog 必须显示：

- 精确课程名称和 code；
- 教师将获得 Course Workspace admin 权限；
- Canvas credential 将用于课程内容同步和 roster convergence；
- 明确的确认与取消操作。

确认后才创建 Teacher Course Authorization、Consent Record 和必要的 pending Course Provisioning 状态。已经授权的重复请求返回幂等结果，不应产生 503 或覆盖 daemon-owned resource mapping。

## Credential 与 OAuth 续接

Canvas token 始终在服务端加密保存，不进入 Portal cookie。Portal cookie 只标识 Portal session。

刷新课程页不清除临时凭证。同一 Canvas 用户 ID 与规范化邮箱重新 LTI launch 时，换发会话并将仍有效的临时凭证关联到新会话，不延长其有效期；切换账号不继承旧会话凭证，登出仍清除当前会话的临时凭证。

读取 Canvas 课程时，仅在凭证被明确拒绝（401 或明确的 scope 不足）时尝试下一个候选；所有候选均被拒才提示重新连接。遇到超时、限流（旧版 Canvas 也可能返回 403）或其他上游失败时，保留本地课程并提供重试，不切换凭证或要求重新连接。

课程授权按以下顺序选择 credential：

1. 教师已有且可用的 durable Canvas Credential；
2. 当前 Authorization Session 中仍有效的临时 credential；
3. 两者均不可用时启动 Canvas OAuth。

选择更多课程不要求重复 OAuth。Reauthorization State 不得再次使用已经被 daemon 判定不可用的 durable credential；优先使用当前新鲜临时 credential，不存在时才重新 OAuth。

因某门课程授权而启动 OAuth 时，Authorization Session 保存 intended `courseId`。callback 返回 `/courses` 后定位该课程并恢复确认 Dialog，但不得自动创建 consent。

## 初始供给失败与人工恢复

初始 Course Provisioning 失败的自动续跑由 daemon 的 DLQ 重放承担：daemon 的 watch 循环按固定间隔（`DLQ_REPLAY_INTERVAL_MS`，默认 5 分钟）重放到期条目，重试预算（`DLQ_MAX_RETRIES`，默认 10，指数退避）耗尽或条目不可重放时被 park，处置由管理员和运维人员受控处理。

凭证陈旧或 scope 不足是常见失败原因，因此教师卡片额外提供次级操作 `重新授权`：确认后 Portal 刷新 Canvas 凭证并把 grant 从 `error` 置回 `pending`，由 daemon 常规轮询按既有幂等步骤续跑供给——已持久化的 tenant / KB / Data Source 映射被复用，不会重建已存在的资源。该操作不消费也不修改 DLQ 条目，Portal 仍不调度、不执行、不声称已重放；重试预算耗尽时，仍由管理员核对并人工处置。

教师卡片显示：

- `课程空间创建失败`；
- `请联系管理员`；
- 可复制支持信息：课程名称/code + Canvas `courseId`；
- 不显示 DLQ ID、pipeline operation、tenant/KB/Data Source ID、credential 或原始外部错误。

管理员后台提供待处理失败摘要和课程详情，可查看：

- Course Provisioning 状态和 `lastSyncError`；
- DLQ operation、脱敏错误、retries、`nextRetryAt` 和创建时间；
- 实体管理操作（暂停 / 恢复同步 / 凭证推送 / 删除 / 撤销）的重试次数、下次重试时间与是否耗尽；
- 失败所属类别，例如供给、成员收敛或删除。

DLQ 在 Portal 中完全只读。删除现有 DLQ retry API 和按钮。Portal 不声称已通知、已批准、已排队或已执行重放。自动重放由 daemon 的 watch 循环承担，Portal 不参与；运维人员仍可对 park 条目人工处置。恢复完成后，教师通过明确的页面刷新操作读取新状态。

`persist_*` 失败无需人工区分：daemon 重放会按 `external_id` 找回已创建的资源（ADR 0010）。

## UI 基础

管理员诊断相对路径 API 请求在浏览器挂载后执行，并随课程参数变化重新取数；有会话直接打开、刷新、客户端导航均须成功。应用接住 resource 的 Suspense 必须提供可访问的可见加载提示，不能因慢网显示整页空白。长课程名和诊断文本允许断行，表格保留局部横向滚动；这些韧性修复不改变全站视觉风格。

`apps/provisioning-web` 使用与主应用相同的样式引擎，应用配置与组件各自维护：

- Ark UI Solid primitives；
- Panda CSS：tokens、Button/Badge/Alert recipes、类型安全页面样式及 document base；PostCSS 编译输出；
- Lucide Solid 图标。

样式随 SSR 首屏与生产构建资产加载。`src/styles.css` 仅声明 CSS layers；独立 LTI 错误 HTML 保留自包含静态 CSS。Portal 不依赖 Park CLI，不从主应用复制整套主题。开发与构建先生成 Panda API，PostCSS 提取 CSS 并支持开发样式更新。

不得从 `apps/web` 直接导入组件，也不为单一消费者创建共享 workspace package。课程卡片、Badge、Alert、Button、Dialog、Spinner、Tooltip 和筛选控件均使用该应用自己的组件层。

## 明确不做

- 教师触发 DLQ 重放或修改 DLQ 条目（重新授权只刷新凭证并把 grant 置回 pending，不消费 DLQ）；
- Portal 调度或执行 DLQ（自动重放只在 daemon 侧）；
- Portal 持有 WeKnora platform credential；
- token 写入浏览器 cookie；
- 向教师暴露内部步骤或原始基础设施错误；
- 多 Canvas Instance 数据模型迁移；
- 新建共享 UI workspace package；
- 用一个综合“同步成功”状态合并内容同步与成员同步。

## 验收场景

1. 未授权教师登录后在 `/courses` 看到当前 Canvas 课程，并可逐门打开确认 Dialog 授权。
2. 已有 durable credential 的教师授权新课程时不再次 OAuth。
3. 需要 OAuth 时，callback 返回原课程并恢复确认 Dialog，不自动授权。
4. 同一页面同时显示未授权、权限开通中、课程空间可用、供给失败、已暂停和 Canvas 不可见课程，操作均符合状态优先级。
5. 共享课程的 Course Workspace 已 active、当前教师 authorization pending 时，页面显示“课程空间可用；你的管理员权限正在开通”。
6. 内容同步与成员同步分别显示来源正确的状态和时间；roster success 不被描述为内容同步成功。
7. 初始供给失败时教师只能复制支持信息、联系管理员或重新授权续跑供给；管理员看到只读诊断，页面不存在 DLQ retry 控件。
8. Canvas credential 失效时，本地课程仍可查看；未授权课程暂不可见，顶部提供重新连接入口。
9. `/authorize` 重定向到 `/courses`，所有导航和 OAuth callback 不再形成第二套教师课程视图。
10. 教师与管理员均可对符合条件的课程 pause/resume，但管理员不能替教师创建或撤销 consent。
