# Canvas LTI 接入设计概览

本文是 Canvas LTI 免登接入的全链路设计概览与文档入口；身份键决策见 [`docs/adr/0003-lti-sis-identity-key.md`](../adr/0003-lti-sis-identity-key.md)，机制细节与运维清单见文末文档地图。

## 术语

| 词 | 意思 |
|---|---|
| **launch** | 用户在 Canvas 课程导航中点击工具入口的动作，Canvas 将签名身份凭证（id_token）POST 给工具端点。 |
| **sub** | 凭证中的用户标识，Canvas 为每个用户生成的 UUIDv4（首次触发 LTI 时生成，源码核实：`lib/lti/messages/jwt_message.rb:117` → `user.lookup_lti_id`），同实例内终身不变，但与任何目录数据（email、SIS id）不可互相推导。 |
| **sis_user_id** | Canvas 学工号，经自定义参数注入 launch custom claim，是 WeKnora 账号/成员与知识库 handoff 的唯一身份权威；Portal 授权键仍为规范化 `primary_email`（见 ADR 0003）。 |
| **ticket** | WeKnora 验证学生 launch 后签发的一次性短时票据，不是登录会话。 |
| **handoff** | Portal 兑换票据、确认课程映射，再把完成码交给原生 SPA。 |
| **S2S** | 服务端之间的调用；学生入口中由 Portal 后端调用 WeKnora。 |

## 目标与非目标

| Canvas 入口 | 谁认证 | 落点 |
|---|---|---|
| 学生课程菜单 | WeKnora 验证平台签名、课程 launch 和发起浏览器；Portal 仅查询 `grants` | 已供给账号有活跃成员资格的课程工作区 |
| 教师入口 | provisioning-web 用独立 Developer Key 验证教师 launch | 教师 Portal 会话和课程中心 |

学生从 Canvas 课程菜单进入 WeKnora 原生工作区。课程开通和名单同步由 daemon 完成，不在 launch 时执行；Deep Linking、AGS、NRPS 不在本设计范围内。

## 三种凭据，不要互换

- **学生 LTI Developer Key**：Canvas 向 WeKnora 提交签名 launch。Portal 只在浏览器跳转中确认课程映射，不为学生创建教师会话。
- **教师 LTI Developer Key**：Canvas 向 Portal 提交另一份 launch。教师进入课程中心不代表已允许读取课程文件。
- **Canvas API OAuth Developer Key**：教师点击「连接 Canvas」授权读取课程、名单和文件。Portal 保存加密凭据，daemon 与 WeKnora 连接器使用教师授权供给和同步；这不是学生的登录凭据。

## 哪个 ID 回答哪个问题？

| 问题 | 应核对的字段 | 常见误用 |
|---|---|---|
| 哪个工具、哪次安装？ | `iss`、`client_id`、launch 的 `deployment_id` | 不要用课程号或 Canvas 管理界面中的工具行号代替 `deployment_id`。一个学生注册可用于多门课。 |
| 是哪个人？ | 签名 custom claim `sis_user_id` 对应预建的 WeKnora 账号 | `sub` 是平台用户标识，不是学工号；不按姓名或教师授权邮箱猜学生身份。 |
| 是哪门课？ | 签名 `context.id` 与 `grants.lti_context_id` 精确匹配 | `course_id` 用于调用 Canvas API，`sis_course_id` 用于展示，二者都不是路由键。 |
| 能进哪个空间？ | grant 的 `tenant_id` 给出目标，WeKnora 的有效成员记录决定是否签发 | grant、LTI 角色和全局管理员身份都不能代替目标空间的成员资格。 |

学生入口仅保证本次登录落到正确的工作区，不保证同一浏览器中不同标签页的会话隔离。开通、名单变更和文件同步由供给流程完成，不在学生点击入口时补做。

## 整体架构

```text
Canvas 课程菜单 → WeKnora 验证 launch 和发起浏览器 → ticket
Portal 兑换 ticket → 按可信 context_id 查 grants → 向 WeKnora 确认 tenant_id
原生 SPA 携完成码和浏览器 cookie → WeKnora 复查成员 → 签发课程会话
```

## 身份模型

- **认证**：学生课程入口使用 Canvas 签名的 launch 验证身份。
- **归并键**：`sis_user_id`（决策与理由见 ADR 0003）——账号 email 是其确定性编码 `<sis>@users.lti.invalid`，launch 解析为一次精确查找，无多路匹配、无建号；`sub` 仅记审计、不参与解析。

- **内部代理键**：WeKnora 仍用自身的用户 ID。账号和成员资格由 daemon 预置；账号不存在不能出票，目标空间成员资格失效则不能完成登录。

## WeKnora 侧存储概览

WeKnora 用 `lti_tickets` 记录票据状态，不保存原始 ticket、route 或 code。课程映射由 Portal 管理；WeKnora 从环境变量读取平台配置，将平台公钥缓存在文件中。

## 部署核对清单（自建 Canvas）

1. 对照 Canvas `security.yml` 的 `lti_iss` 与实际 launch 的 `iss`，不要把可访问的 Canvas URL 直接当作 issuer。
2. 在 WeKnora 容器内核对 Canvas 域名解析、TLS 信任和 JWKS 抓取；内网来源只放行所需域名，不关闭 TLS 校验。
3. 核对学生工具安装 ID 和公开回调路径。`LTI_HANDOFF_URL` 指向 Portal，不是独立 Web，也不是 SPA。
4. Canvas 发起失败看 `production.log`；发起成功后按 launch、Portal 兑换和确认、SPA 完成登录逐段定位。

## 文档地图

| 文档 | 职责 |
|---|---|
| [`docs/adr/0003-lti-sis-identity-key.md`](../adr/0003-lti-sis-identity-key.md) | 身份键决策（design intention） |
| [`docs/adr/0004-portal-own-lti-launch.md`](../adr/0004-portal-own-lti-launch.md) | Portal 自建 LTI 登录决策（双工具架构、死循环拆解） |
| [`docs/auth/portal-lti-launch-design.md`](./portal-lti-launch-design.md) | Portal LTI 免登的选型、Canvas 实测与设计（@lti-tool/core、部署配置） |
| [ADR 0011](../adr/0011-native-course-entry.md) | Canvas 学生课程入口选型 |
| [`docs/auth/lti-handoff-design.md`](./lti-handoff-design.md) | web 与 provisioning 侧机制设计（换票次序、课程路由、会话 cookie、失败页语义） |
| [`docs/auth/lti-handoff-weknora-side.md`](./lti-handoff-weknora-side.md) | WeKnora 对外行为契约（launch 解析、ticket、redeem、配置面） |
| [`docs/auth/lti-deployment-guide.md`](./lti-deployment-guide.md) | 上线步骤、Portal LTI 配置、迁移、验收与故障对照 |
| [`docs/provisioning-service/api-reference.md`](../provisioning-service/api-reference.md) | Canvas 与 WeKnora 端点契约（含 include 参数与权限） |
| [`docs/provisioning-service/db-schema.md`](../provisioning-service/db-schema.md) | provisioning 表结构（grants 路由键、enrollments 身份键） |
| [`docs/provisioning-service/known-gaps.md`](../provisioning-service/known-gaps.md) | 已知边界与暂不处理项（以标题引用） |
