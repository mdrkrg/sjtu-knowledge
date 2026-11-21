# 学生从 Canvas 进入 WeKnora 原生工作区

**决策：Canvas 学生课程入口从 `apps/web` 迁至 WeKnora 原生工作区。** `apps/web` 仍可独立部署。

原先由 `apps/web` 兑换票据、查找课程工作区并建立 Web 会话。学生现在使用 WeKnora 原生界面，无需再通过另一套前端建立会话。课程映射仍由拥有 `grants` 的 Portal 确认；学生不登录教师 Portal，WeKnora 也不访问 provisioning 数据库或 API。

1. WeKnora 将短期 HttpOnly cookie 与签名 state 绑定，直接重定向至 Canvas。launch 验证通过后为已供给的账号出票；在 WeKnora 嵌入页确认 Web Storage 可用，才进入 Portal 兑换。
2. Portal 后端凭共享密钥兑换 ticket，从响应取得 `context_id` 和一次性 `route`。只用该 context 查本库 `grants`，把 `route` 与映射得到的 `tenant_id` 交回 WeKnora。Portal 不指定用户，也不持有学生 token。
3. Portal 用 `303` 把浏览器送到固定原生 SPA 的 `#course_lti_code`。浏览器在 WeKnora 同源提交 code。WeKnora 原子核对浏览器绑定、消费 code，按票内用户复查账号与目标空间的有效成员资格，记录刷新落点并签发会话。SPA 验证 `/auth/me` 的用户和工作区后才保存会话。

如果找不到课程映射、成员校验失败或凭据已失效，学生不会进入默认工作区。嵌入页无法使用存储或 cookie 时，应在顶层窗口从 Canvas 重新发起登录，而不是复制回跳地址。入口保证本次登录进入对应课程，不保证不同标签页的会话相互隔离。
