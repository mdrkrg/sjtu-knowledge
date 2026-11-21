# WeKnora 侧 LTI 行为说明

本文描述 Canvas 学生工具与 Portal、原生 SPA 的契约。教师 Portal 是单独的工具。

## 1. 角色边界：两个问题分开回答

- **这个人是谁？** WeKnora 验证 Canvas 签名后，按学工号查找已开通的账号。查不到账号就不签发票据。
- **能进入哪个工作区？** Portal 按兑换票据得到的 `context_id` 查找课程工作区。WeKnora 在 `/lti/course/finish` 核对账号状态和该空间的成员资格，通过后才签发会话。管理员也必须是该空间的活跃成员。

## 2. launch 与 ticket

1. Canvas 在浏览器中发起登录。WeKnora 将短期 `__Host-weknora-course` cookie 的摘要写入签名 state，然后直接重定向回 Canvas 授权。不要在授权前插入工具页面；这样可能导致 Canvas 取不到已有会话，返回 `login_required`。
2. 浏览器带着 state 和 `id_token` 回到 `/lti/launch`。WeKnora 核对 cookie、平台签名、issuer、audience、nonce、安装筛选和目录身份。nonce 防止一份 launch 重复出票。此时才在工具 origin 探测 Web Storage；不可用时显示不依赖 SPA 的重新进入提示。

## 3. 身份解析（launch 时）

Canvas 通过 `sis_user_id=$Canvas.user.sisSourceId` 传入学工号。WeKnora 读取 `LTI_DIRECTORY_CLAIM` 指定的字段，以 `<学工号>@<LTI_PLACEHOLDER_DOMAIN>` 精确查找 daemon 预建的账号。默认域名 `users.lti.invalid` 专供这类账号使用。

如果 launch 缺少学工号，或名单尚未同步、账号还不存在，登录就会停止。WeKnora 不会在此时建号，也不会改用真实邮箱或 `sub` 匹配。

## 4. S2S 换票与浏览器完成登录

| POST 路径 | 调用者 → WeKnora | 成功响应 |
|---|---|---|
| `/lti/login_initiations` | Canvas 发起浏览器登录 | 写浏览器绑定 cookie，直接重定向至 Canvas 授权 |
| `/lti/launch` | 原浏览器提交签名 token 与 state | 验证绑定与身份，检查工具 origin 的存储；成功后进入固定 Portal handoff，查询串只带 ticket |
| `/lti/course/redeem` | Portal 服务端凭共享密钥提交 `{ticket}` | `{context_id, route}` |
| `/lti/course/confirm` | Portal 服务端凭共享密钥提交 `{route, tenant_id}` | `{code}` |
| `/lti/course/finish` | SPA 同源提交 `{code}`，携带发起浏览器的 cookie | `{user_id, tenant_id, token, refresh_token}` |

Portal 的 `GET /api/course-entry/handoff?ticket=…` 只接收一张票。`redeem` 与 `confirm` 都是服务端 POST，使用 `Authorization: Bearer <共享密钥>`，不跟随重定向。两次调用之间只有一次课程映射查询；Portal 不能指定用户，也没有访问或刷新 token。

Portal 返回 `303` 到固定 SPA 地址，fragment 只含 `#course_lti_code=…`。SPA 清掉 fragment，再用同源 JSON 请求完成签发。WeKnora 用 code **与** cookie 摘要原子领用，按票内账号和目标空间复查资格。SPA 用候选 bearer 调 `/api/v1/auth/me`，比对 `user.id` 与 `tenant.id`，通过后才保存会话并请求知识库。

`ticket → route → code` 共用同一段有效期，每一步只能执行一次。WeKnora 在 `lti_tickets` 中记录状态，不保存 ticket、route 或 code 的原值。其他浏览器即使拿到完成码，也不能登录或使该码失效。发起登录的浏览器一旦消费完成码，若网络中断或成员校验失败，应从 Canvas 课程菜单重新进入，不要重试同一个码。

## 5. 配置与公钥

### 两个方向的 JWKS

| 使用者 | 获取什么 | 运维要求 |
|---|---|---|
| WeKnora 验证 Canvas 的 `id_token` | 固定 `LTI_JWKS_URL` 上的**平台公钥集** | 容器能解析并信任 Canvas HTTPS；内网实例只放行必要来源。离线时只接受来源、时效、`kid` 都匹配的可信快照；轮换时原子替换整份快照。 |
| Canvas 读取学生工具的公钥 | WeKnora 公开前缀下的 `/.well-known/jwks.json` | Compose Nginx 提供只读静态**工具公钥集**。不要发布平台缓存，也不要向学生工具容器挂载私钥。 |

在 WeKnora Compose 部署目录中，两个文件不能混用：

- `./data/lti-public/jwks.json` 是供 Canvas 读取的工具公钥集，由 Nginx 只读挂载。轮换工具公钥时更新这个文件，不改平台缓存。
- `./data/lti-cache/canvas-jwks.json` 是 WeKnora 验证 Canvas 签名的平台缓存，目录须允许后端写入，不对外发布。正常刷新间隔为 1 小时，未知 `kid` 的刷新冷却为 30 秒，离线快照最多使用 24 小时。离线恢复时原子替换可信快照并重启；`source` 须匹配 `LTI_JWKS_URL`，`fetched_at` 保留实际获取时间，`jwks` 为平台公钥集。不要靠改时间戳延长旧密钥寿命。

## 6. iframe 与反代

原生 SPA 与 `/lti/` 必须同源；跨 origin 的 Canvas 嵌入由 Compose Nginx 提供支持。代理保留 `Origin`、`Cookie`、`Set-Cookie`，不记录票据和重定向值。配置及排障见[部署指南](lti-deployment-guide.md)。

## 7. 不由 WeKnora 承担的事项

- 课程映射由 Portal 查询自己的 provisioning 库。
- 账号创建与成员授予由 daemon 完成；launch 不补成员，LTI 角色不替代成员资格。
