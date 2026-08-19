# 课程知识库自动供给：实现方案与架构选型

## 1. 背景与目标

老师在 Canvas 开设课程后，系统自动完成知识库供给：

- 为课程创建 WeKnora 租户，授课教师为该租户管理员；
- 创建知识库与 Canvas 数据源（覆盖整门课程，文件增量自动纳入）；
- 学生加入课程后自动成为租户成员（viewer），用自己的账户消费 RAG 能力。

核心约束：

- **主数据源为 Canvas**：课程、授课教师、选课名单、学期、文件均由 Canvas API 提供；
- **无账户级凭证**：校方不提供管理账号，只能使用授课教师本人的 OAuth 凭证调用 Canvas；
- **显式授权**：每门课都必须经教师显式授权后才供给，新课程需再次授权，不自动处理；
- **纯轮询、日级容错**：无事件驱动，感知与撤销延迟按日级接受；
- **教师自助授权**：教师经上层应用 SSO 识别身份后，在授权页勾选本人课程，无需登录 WeKnora；
- **管理端最小化**：只保留只读异常状态页，异常处置由 daemon 自动完成；
- 校方提供测试 Canvas 环境用于开发对接。

## 2. 总体架构

供给门户与供给服务两个进程共享一个 PostgreSQL（本地 compose 部署），WeKnora 作为被集成方，Canvas 为主数据源：

```
教师 / 运维 ──► 供给门户（apps/provisioning-web，SolidStart）
                  │  jaccount SSO + Canvas OAuth 授权
                  ▼
             共享 PostgreSQL ◄──► 供给服务 daemon（apps/provisioning-daemon，轮询 + run-once 双模式）
                  ▲
                  │  平台 API Key（控制面）
              WeKnora（租户 / 知识库 / 数据源 / 成员）
                  │  教师 token
              Canvas LMS
```

核心数据流：

| 流向 | 内容 | 关键字段 |
|---|---|---|
| 门户 → 共享库 | 教师授权后写入开通任务、加密凭证与教师成员关系 | `grants(status=pending)`、`tokens`（AES-GCM 加密）、`course_teachers(status=pending)` |
| daemon → 共享库 | 消费开通任务；回写供给映射、教师成员、名单、同步与重试状态 | `grants(tenant_id/kb_id/ds_id/status/last_sync_error)`、`course_teachers(status)`、`enrollments`、`roster_sync_log`、`dlq` |
| daemon → WeKnora | 平台 API Key 执行建租户、建知识库、建数据源、成员管理、凭证注入 | 全部供给操作 |
| daemon → Canvas | 教师 token 拉选课名单；凭证失效时刷新并回写 WeKnora | 每 6h 一轮 |
| WeKnora → Canvas | 课程文件增量同步（每数据源自带定时任务），同步状态可只读检测 | 资源标识 `course:<id>` |
| 管理端 | 只读展示异常课程与原因 | `grants` + `roster_sync_log` |

## 3. 组件设计

### 3.1 供给门户（apps/provisioning-web）

SolidStart 应用，包含两个页面：

- **教师授权页**：jaccount 登录 → Canvas OAuth 授权 → 拉取本人课程列表 → 勾选课程 → 写库触发开通；
- **只读管理端**：异常状态课程、教师与原因列表，由运维邮箱白名单控制访问。

身份识别（jaccount）：

- 无自动发现与用户信息接口，仅 authorize 与 token 两个端点；scope 取 `openid`，token 端点优先 Basic 认证；
- 身份令牌**能返回但无签名校验**，仅做解码（jose `decodeJwt`）读取 claims；
- 身份键为 `sub`（账号名），邮箱手动拼接为 `sub@jaccount 邮箱域名`，必须与 WeKnora 合成规则一致；
- 身份令牌另含姓名（`name`）、学工号（`code`）、用户类型（`type`），可作教师页面门槛与身份核验辅助字段。

职责边界：

- 门户**不直连 WeKnora**；教师用户预建由 daemon 供给管线内的幂等步骤完成，语义等价且少一条凭证通道；
- WeKnora 侧同步异常由 daemon 回写 `grants.last_sync_error`，管理端只读共享库即可。

### 3.2 供给服务（apps/provisioning-daemon）

TypeScript + Node，CLI 子命令：

| 子命令 | 模式 | 说明 |
|---|---|---|
| `watch` | 长跑 | 开通任务轮询（30s–1min）+ 周期定时任务（名单刷新 6h） |
| `provision-pending` | run-once | 消费开通任务，执行供给管线 |
| `roster-sweep` | run-once | 名单刷新 + 健康检查 + token 刷新回写 |
| `dlq-replay` | run-once | 到期重试队列回放 |
| `grant <courseId> <teacherEmail>` | 交互（dev stand-in） | 终端打印 Canvas OAuth 授权链接（OOB redirect，无需 dev key 注册），用户粘贴授权码后换取 access/refresh token，vault 加密写入 pending grant；替代门户回调的临时方案 |
| `bootstrap-canvas <spec-file.json>` | run-once（dev） | 按 spec 幂等创建/复用 Canvas term、用户、课程与选课夹具（SIS id 幂等），需 `CANVAS_ADMIN_TOKEN` |

run-once 子命令每项幂等、可用数据库锁声明任务，为将来容器编排直接调度预留。

职责清单：

- 供给管线：消费开通任务并依次执行建租户、加成员、建知识库、建数据源、注入凭证、首次同步，每步幂等、失败入 DLQ 指数退避；以 `grants` 中 tenant/kb/ds 字段"已存在则跳过"为幂等依据，首次开通与重授权恢复共用同一条管线；
- 名单刷新：周期拉取选课名单（`GET /courses/:id/enrollments?include[]=email` 取邮箱，需 `read_email_addresses` 权限；默认 10 条/页、上限 100，须处理分页），与本地比对收敛成员（加/退）；
- token 刷新：教师凭证失效时刷新并回写 WeKnora；
- 健康检查与异常流转：随名单轮询检测课程取消、教师变更、凭证失效，自动置重授权或归档状态并保留数据。

### 3.3 共享核心（packages/provisioning-core）

- PostgreSQL 访问：postgres.js 驱动 + drizzle-orm（含 drizzle-kit 迁移，自定义迁移 runner）；
- 凭证加密：Node 内置 crypto 的 AES-GCM envelope（密钥版本化）；
- 请求校验（zod）、日志脱敏、配置加载。

### 3.4 WeKnora 集成

- 全部供给操作通过平台 API Key 调用 HTTP API，租户定位靠 `X-Tenant-ID` 头；
- 扩展现有 SDK（`@sjtu-knowledge/weknora-sdk`）：系统建用户（目标环境已具备）、数据源管理（创建 / 注入凭证 / 暂停恢复）；
- 教师与学生用户统一预建（随机密码占位、无个人空间），SSO 为唯一登录路径；
- Canvas 数据源配置：`resource_ids: ["course:<id>"]` 覆盖整门课程，`sync_schedule` 每 6h，增量与删除同步开启。

## 4. 用户操作流程

**教师（授权页）**：

1. 访问授权页 → jaccount 登录，解码身份令牌得到邮箱与类型；
2. 无有效 Canvas 凭证（无记录或已过期；实际失效以调用 401 为准）时跳转 Canvas OAuth 授权（一次性 state 与教师会话绑定，参照 `apps/web` 的 OAuth 一次性事务模式），回调后凭证加密入库；
3. 授权页用教师 token 拉取本人课程列表（`GET /courses?enrollment_state=active&include[]=term`）；
4. 勾选要授权的课程 → 确认用途说明（明示"将同步所选课程全部文件，学生可只读访问"）；
5. 记录课程学期（term）信息，作为管理端展示元数据；
6. 写 `grants(status=pending)` + `tokens` → daemon 轮询开通；授权中断可重试，幂等；已开通课程的其他教师授权 → 写 `course_teachers(status=pending)`，由 daemon 预建用户并加管理员成员。

**运维（管理端）**：

1. jaccount 登录 → 邮箱白名单校验；
2. 只读浏览异常列表（`reauthorize / error / archived` 课程、教师与原因），排查后走手动兜底（调 API / 查库）。

## 5. 核心数据流

**教师授权开通**：教师勾选授权 → 写开通任务与凭证 → daemon 消费并执行管线（租户 → 教师管理员 → 知识库 → 数据源 → 凭证注入 → 首次同步）→ 课程转活跃；每步幂等，失败入 DLQ。

**学生加入与退课**：名单刷新发现新学生 → 预建用户 → 加入租户（viewer）并记录 `weknora_user_id`；发现退课 → 按存储的 `weknora_user_id` 移除成员，撤销上界约为校方同步周期加刷新周期。

**文件增量同步**：由 WeKnora 每数据源定时任务承担，资源标识覆盖整门课程现有与未来文件，以文件时间戳判定增量，删除同步开启。

**授权失效与重授权**：同步报凭证无效或名单轮询刷新失败 → 课程置 `reauthorize`，同一教师名下课程一并置位 → 教师重新授权（回调时新 token 入 vault，并将该教师名下全部 `reauthorize` 课程统一置 `pending`）→ daemon 复用开通管线恢复：已存在资源跳过，仅执行凭证回写、恢复数据源并触发一次同步 → 置 `active`。

**课程异常**：课程取消或主教师变更 → daemon 自动暂停数据源并置 `archived`（保留全部数据），或置 `reauthorize` 待新教师接手；学生成员关系保留，人工兜底走运维直接调 API 或查库。

**多教师**：第一个完成授权的教师为主教师（`grants.primary_teacher_email`），驱动数据源与名单轮询；其他教师授权时门户写 `course_teachers(status=pending)`，daemon 预建用户并加管理员成员（`role=admin`），不重建资源；主教师失效由运维人工切换（调整 `course_teachers` 角色与 `grants` 主教师，凭证回写 WeKnora）。

## 6. 数据模型与状态流转

六张表（字段语义见下，完整列定义见 [db-schema.md](./db-schema.md)）：

**grants — 课程授权与供给映射**

- `course_id`：主键，Canvas 课程 id；
- `primary_teacher_email`：主教师身份键，与 WeKnora 预建用户一致；
- `primary_teacher_sis_user_id`：学工号，参考键；
- `status`：状态枚举，流转见下；
- `tenant_id` / `kb_id` / `ds_id`：WeKnora 映射，供给成功后由 daemon 回填，是幂等依据；
- `last_sync_error`：daemon 回写的同步 / 凭证异常原因，管理端展示；
- `term_id` / `term_name`：课程学期记录（管理端展示元数据）；
- `created_at` / `updated_at`。

**tokens — 教师凭证（vault）**

- `teacher_email`：主键，对应主教师；
- `encrypted_access_token` / `encrypted_refresh_token`：AES-GCM 加密信封；
- `expires_at`：仅供参考，刷新以 401 为准；
- `last_refreshed_at`；
- 写入方：门户（授权回调）；刷新方：daemon（唯一）。

**course_teachers — 课程教师成员关系（多教师）**

- `course_id` + `teacher_email`：联合主键；
- `role`：`primary`（主教师）/ `admin`（补充管理员）；
- `status`：`pending` / `active`（pending = 待 daemon 加成员，成功后置 active）；
- `updated_at`；
- 主教师行与 `grants.primary_teacher_email` 对应，换主教师由运维人工调整。

**enrollments — 名单快照**

- `course_id` + `student_email`：联合主键，邮箱是身份键（与 WeKnora 预建用户一致）；
- `student_sis_user_id`：学工号，可空参考列（read_sis 权限缺失时不影响名单功能）；
- `weknora_user_id`：WeKnora 用户 id，加成员时从响应写入（退课移除成员用）；
- `status`：`active` / `left`；
- `updated_at`。

**roster_sync_log — 名单刷新与健康检查日志**

- `id`：主键；
- `course_id`；
- `status`：`success` / `partial` / `failed`；
- `error`：原因（401、404、课程取消等），管理端展示；
- `run_at`。

**dlq — 失败重试队列**

- `id`：主键；
- `course_id`；
- `operation`：供给步骤名，如 `create_tenant`；
- `payload`：jsonb 操作参数，失败重放用；
- `error`：最近失败原因；
- `retries`：指数退避计数；
- `next_retry_at`：回放扫描依据；
- `created_at`。

状态流转（列表）：

- `pending → active`：开通管线成功，回填 tenant/kb/ds 映射；
- `pending → error`：开通失败入 DLQ；重试成功 → `active`，持续失败保持 `error`；
- `active → reauthorize`：凭证失效或主教师变更，按教师扇出（名下全部课程同时置位）；
- `reauthorize → pending`：教师重新授权回调后统一置位；管线对已存在资源跳过（不重建租户/KB/DS），仅回写凭证、恢复数据源并触发一次同步 → `active`；
- `active → archived`：课程删除（404）或完结（`workflow_state=completed`），daemon 自动暂停数据源并保留全部数据；`unpublished` 视为临时待发布态，供给与名单保持 active，发布后自动接续，不归档；
- `archived → active`：人工兜底恢复。

所有 WeKnora 侧副作用操作失败后可重放，映射表即幂等依据。

## 7. 鉴权与安全

| 凭证 | 用途与约束 |
|---|---|
| 平台 API Key | 全部供给操作；最小能力授予，可单独吊销 |
| 教师 OAuth token | Canvas 文件同步与名单轮询；加密入库，由 daemon 唯一刷新并回写 WeKnora（confidential client 不轮换 refresh token，双副本方案成立） |
| 学生 JWT | RAG 消费（viewer 角色），多课程需携带租户标识 |
| jaccount 会话 | 门户登录态由门户自己管理（数据库会话 + 加密 cookie），凭证不入库 |

安全要点：

- 教师凭证 AES-GCM 加密存储，日志脱敏，token 不入日志；
- OAuth 授权流程带一次性 state 校验，授权页明示用途与勾选课程清单；
- 预建用户随机密码仅占位、不发放、不存储；
- 学生名单与教师凭证属 PII，异常页限运维访问并明确保留期。

## 8. 架构选型

- **应用形态：新建供给门户，不并入现有学生端**。两者鉴权模型（jaccount 直连 vs WeKnora 登录）、数据库方言（PostgreSQL vs SQLite）、受众与发布节奏均不同，合并收益低、风险高；
- **daemon 技术栈：TypeScript + Node**，与门户同 runtime、同 workspace，直接共享 schema、加密与 SDK；负载为纯 I/O 型轮询任务，无需其他语言；
- **数据库：PostgreSQL，本地 compose 部署**，共享核心包负责 schema 与迁移；
- **不引入 Redis**：开通任务以共享库 pending 状态加高频轮询实现，DLQ 就在库内，无跨服务消息需求；
- **OAuth 客户端：oauth4webapi + jose**。oauth4webapi 做协议层（授权、换码、刷新、state 校验，零依赖、无需发现端点）；jose 做身份令牌解码与签名处理；jaccount 与 Canvas 各持一个客户端实例；
- **jaccount 集成**：身份令牌仅解码不验签，`sub` 拼邮箱为身份键，合成规则与 WeKnora 一致；`type`/`code` claims 作辅助（教师门槛、学工号对照）；
- **Canvas 现状（源码核实）**：confidential client 不轮换 refresh token；dev key 移除 scope 会自动吊销已发 token；token 响应含用户对象，`expires_in` 仅在 dev key 开启自动过期时返回；
- **开通触发**：授权后 daemon 轮询 pending 触发（分钟级延迟，可接受），后续如体验需要可改为 daemon 内部触发端点；
- **学期判定降级**：试点期只记录学期信息（管理端展示），不做拒绝与告警逻辑，避免学期段映射成为前置依赖。

## 9. 实施里程碑

| 阶段 | 内容 |
|---|---|
| M0 骨架 | 共享核心包（schema、迁移、加密、校验）；门户与 daemon 脚手架；compose 起 PostgreSQL；构建与 CI 扩展；SDK 扩展 |
| M1 教师授权 | jaccount 登录（身份令牌解码与邮箱合成）；Canvas OAuth；课程列表勾选；写授权记录与加密凭证 |
| M2 供给管线 | daemon 开通消费、幂等供给步骤、DLQ 退避 |
| M3 周期任务 | 名单刷新、token 刷新回写、健康检查与异常流转（重授权/归档）、教师扇出 |
| M4 管理端与试点 | 只读异常页完善；测试 Canvas 对接与配置收口；部署上线 |

## 10. 待确认事项

校方侧（均有安全默认值，PoC 首轮自测即可，不阻塞开工）：

- dev key 是否启用 scope 限定（决定授权链接是否携带最小只读 scope）；
- token 策略是否默认（访问令牌短期 + 刷新令牌长期不轮换）；
- 教师是否保留读取学生学工号权限（缺失则身份匹配降级为邮箱，功能不受影响）；
- 测试 Canvas 环境的 dev key 与数据形态。

团队侧：

- PII 与日志保留期（默认建议：`enrollments` 的 `left` 行保留 1 年、`roster_sync_log` 保留 90 天，异常页展示不落库）；
- 教师页面是否启用 jaccount `type` 门槛（默认不启用，全部类型可进授权页）。
