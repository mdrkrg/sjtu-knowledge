# 本地假上游开发入口

Web：`just dev-web-fake`，说明见 [Web local fake mode](../../apps/web/README.md#local-fake-mode)。

## Portal 沙箱

```sh
just dev-portal-fake
# 等价入口（依赖已安装时）
pnpm --filter @sjtu-knowledge/e2e run dev:portal
```

需要 pnpm 固定的 Node 26.10.0、Docker Compose 或 Podman Compose。手动使用不需要
Playwright 或 Chromium。启动器构建 core / SDK / frontend-utils，迁移专用数据库，
启动真实 Portal、fake Canvas、fake WeKnora 与控制台；daemon 任务由控制台手动触发。

默认资源全部监听 `127.0.0.1`：

| 资源 | 默认地址 |
| --- | --- |
| 控制台 | http://127.0.0.1:4503 |
| Portal | http://127.0.0.1:4500 |
| fake WeKnora | http://127.0.0.1:4501 |
| fake Canvas | http://127.0.0.1:4502 |
| PostgreSQL | `5437`，库 `provisioning_dev_fake`，合成用户/密码 `postgres/postgres` |

可选变量：

- `PORTAL_FAKE_PORT_BASE`：Portal HTTP 端口；后面三个端口依次分配给 WeKnora、Canvas、控制台。
- `PORTAL_FAKE_DB_PORT`：专用 PostgreSQL 回环端口；不得与四个 HTTP 端口重叠。
- `PORTAL_FAKE_COMPOSE_COMMAND`：例如 `podman compose` 或 `podman-compose`；未设时优先 Docker，回退 Podman。

```sh
PORTAL_FAKE_PORT_BASE=4600 PORTAL_FAKE_DB_PORT=5447 \
  PORTAL_FAKE_COMPOSE_COMMAND="podman compose" just dev-portal-fake
```

HTTP 端口固定且必须可用。数据库使用专用 project `sjtu-portal-dev-fake` 和 volume
`portal-pg-fake-data`；更换 HTTP 端口沿用该数据，同库仅允许一个实例。

## 操作主线

### 修改控制台界面

修改 `portal-ui` 组件或样式后刷新控制台即可；修改控制服务、启动器或白名单后需重启并 reset。
`pnpm --filter @sjtu-knowledge/e2e run typecheck` 检查 Node 与浏览器代码，`build:portal-ui`
执行客户端构建检查。控制台采用无 HMR 的 Vite middleware，浏览器仅接收 Portal 地址和测试状态。

### 登录与课程操作

1. 打开控制台，点 **以教师身份进入**；iframe 经 fake Canvas 的真实 OIDC/LTI 链路进入 Portal。
2. 第一次进入点 Portal 的 **连接 Canvas**，经 fake OAuth 获取凭证；选择课程并 **确认授权**。
3. 点 **处理课程申请与同步设置**（poll-once），将已授权课程开通；结束后自动刷新 Portal iframe。
4. 在 Portal 请求暂停、恢复或重新同步，再点上述按钮处理。重新同步按钮出现在内容失败/部分成功等适用状态。
5. 点 **更新课程学生名单**（roster-sweep）；选择课程、**模拟测试学生退课**，再更新名单观察结果。
6. 对尚未开通的另一门课程先点 **让下次课程开通失败**，再授权、开通；观察 error / DLQ，
   到期后点 **重试失败的后台任务**（dlq-replay）恢复。注入仅一次，针对下一个 `POST /api/v1/tenants`；没有匹配调用时会保留。
7. 切换 **以管理员身份进入**，用 Portal 的管理员入口查看诊断。新窗口链接与 iframe 共享 Portal 会话。

身份为 `teacher@portal.local` / `admin@portal.local`，学生为 `student@portal.local`；
没有密码登录或直接写入会话的快捷路径。fake 登录用户是整个沙箱共享的，不能同时模拟多个独立 Canvas 浏览器身份。

**所有后台任务都作用于整个沙箱，不是所选课程。** 控制台固定以 `--mode dev` 执行
`poll-once`、`provision-pending`、`roster-sweep` 和 `dlq-replay`；命令与参数由服务端白名单确定，
数据库和上游由沙箱配置隔离。

任务异步返回 running / succeeded / failed；一次只允许一个控制台动作，包括 reset 和身份切换。
**退出码 0 只表示任务运行结束，不表示每门课程都成功**：课程失败可能仍在 grant / DLQ。
命令默认超时 3 分钟；关闭或超时会终止对应 CLI 进程。

日志目录为 `e2e/test-results/dev-portal/logs/`，保留完整命令日志；控制台只显示最近 32768 字符。
磁盘日志不自动轮转，长期使用请在停机后按需清理此目录。

## 操作测试与状态示例

- **操作测试**：两门初始未授权课程，真实 fake OAuth token、Canvas seed ID 与供给资源；手动运行 daemon。
- **状态示例**：17 种授权/供给/同步/暂停组合，含重试、DLQ、成员快照和跨学期分组。
  登录仍经过 fake LTI；资源映射和同步历史是布局数据。该模式仅用于查看，Portal 写操作会修改示例数据。

两种模式互斥。切换需确认 reset；控制服务会重置数据库与 fakes、重启 Portal 并使当前会话失效。
reset 失败时仅允许重试 reset。

## 持久化、重启与清理

Ctrl+C 停止控制台、在途命令、Portal 和 fakes；**数据库容器与卷保留**。
空库自动 seed；启动器仅在显式 reset 时清理已有记录。fake 内存状态随进程结束，重启后需 reset
以重建有效 token 和资源映射。
不要让正式 daemon 手动连接此库，也不要把沙箱配置用于真实 Canvas / WeKnora。

只停止数据库（Docker 用户将 `podman compose` 换为 `docker compose`）：

```sh
podman compose -p sjtu-portal-dev-fake -f compose.dev.yaml --profile portal-fake stop portal-fake-db
```

需要彻底删除沙箱数据库时，先退出入口，再确认只操作此专用 project：

```sh
# 不可逆：删除此 project 的容器和数据库卷，不要用于其他开发/测试 project。
podman compose -p sjtu-portal-dev-fake -f compose.dev.yaml --profile portal-fake down --volumes
```

沙箱仅供本机开发，拒绝 production 并只绑定回环地址。合成凭证是公开数据，
**不要通过端口转发、反向代理或共享机器对外暴露沙箱**。

## 验证

```sh
pnpm --filter @sjtu-knowledge/e2e run test:fakes  # 无 Compose 的配置/控制/进程/fake 契约
just e2e-browsers                              # 浏览器测试前安装 Chromium
just test-portal-fake                          # 真实 Portal + PostgreSQL + 浏览器
```

`test-portal-fake` 使用独立 project、端口和数据库卷并显式 reset；它不包含在
`just verify` 或 `just test-e2e` 中。`test:fakes` 覆盖控制服务与 Vite 资源边界。
