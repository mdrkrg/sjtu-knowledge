# LTI 身份键采用学工号（sis_user_id）

WeKnora 账号以 email 为身份键（建号、幂等认领、登录都绕不开），但 Canvas 无法稳定提供 email：用户可自行改为个人邮箱、可能缺失、后缀不可控；签名 `sub`（UUID）与任何目录数据不可互相推导。对所有角色唯一稳定的标识是 `sis_user_id`，经 Canvas 自定义参数注入 launch claim，教师与学生同一接口可得。此前的「绑定推送」方案（预推学工号→账号映射存储 + `lti_binding_pushed_at` 收敛标记自愈）依赖额外 API 与存储，且教师侧无法覆盖。

决策：**`sis_user_id` 是跨服务唯一身份权威，映射不做存储、变成可推导的约定**——WeKnora 账号 email = `<sis_user_id>@users.lti.invalid`（RFC 2606 保留域），username = `sis_user_id`；email 仅是身份的确定性编码，不承载语义。launch 解析是精确等值查找、**零建号**、fail-closed（claim 缺失渲染「服务配置错误」页，账号未命中渲染「名单尚未同步」页）；daemon sweep 是账号与成员资格的唯一创建方，解析与名单同步天然最终一致。绑定的推送流程、收敛标记、绑定管理 API 与 `LTI_REGISTRATION_ID` 配置链随本决策全部移除。

键的职责分离：Portal 授权键保持规范化 `primary_email`（allowlist、credential、consent），教师 email 变更只影响 Portal 授权身份；WeKnora 账号与成员键为学工号合成邮箱，学生与教师同路径。本地名册 `enrollments` 以 `(course_id, student_sis_user_id)` 为主键，email 为可空展示列、不发给 WeKnora；移除侧对称护栏——远端学生行存在但无一可识别时视为数据质量故障，本轮跳过移除而非按空名单收敛。机制细节见 `docs/auth/lti-handoff-design.md` 与 `lti-handoff-weknora-side.md`，部署前提见 `lti-deployment-guide.md`。

## Considered Options

- 绑定推送（预推「学工号→userId」映射存储）：rejected，因为需要额外 API、存储与收敛标记，教师侧学工号缺失无法覆盖，launch 解析仍保有多路匹配的脆弱性。
- launch 时按 email 匹配或降级建号：rejected，因为 email 不稳定且可被用户自改；sis 后到时会产生双账号且无清理路径；真实 email 账号对确定性解析不可达。
- launch 时即时建号：rejected，因为账号可建而成员资格仍需名单预置，用户首次进入必然失败；零建号使解析语义单一（命中或明确失败页）。

## Consequences

WeKnora 对外交互面少一个绑定 API，daemon 少一个配置开关；`ensureUser` 409 在正常数据流中结构性消失，触发即数据异常走 DLQ 待人工。已知边界如实接受：实例覆写关闭 `read_sis` 或用户无 SIS pseudonym 时该用户不可经 LTI（partial 日志即观测面，不引入 email 兜底）；学号变更（升学、SIS re-key）后旧账号成为孤儿，处置为人工运维合并、不做自愈；多 issuer 场景下身份键需加前缀，为演进项、现在不实现。known-gaps 的 #2/#7/#8/#9 随本决策关闭并删除；gap 条目以标题而非编号被引用。Canvas 侧部署前提两项：自定义参数 `sis_user_id=$Canvas.user.sisSourceId` 注入，注册行 `directory_claim` 配置且 `read_sis` 未被实例覆写（教师默认开启）。
