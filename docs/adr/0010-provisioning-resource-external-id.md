# 供给资源身份采用通用 external_id

取代 [ADR 0006](0006-provisioning-create-idempotency.md)。原来的 `course-<id>` 既是名称也是查找键。换成教师可读的名称后，同名、改名或 SIS 课程 ID 变更都可能让重试认错资源。**名称用于展示，`external_id` 用于恢复。**

## 如何找回资源

一个 WeKnora 只对接一个 Canvas 实例。daemon 用 `grants.course_id` 生成 `K = canvas:<courseId>`，不另存键。更换 Canvas 访问地址不影响恢复。WeKnora 不解析这个值。

| 资源 | external_id | 在哪里唯一 |
|---|---|---|
| 工作区 | `K` | 全平台 |
| 知识库 | `K:kb` | 同一租户内 |
| 数据源 | `K:ds` | 同一租户的同一知识库内 |

- 只有平台 API key 可以在创建时写入 `external_id`，之后不可修改；超过 255 字符报错，不截断。课程 ID 不必保密，防止抢占靠的是写权限。
- 缺映射时按表中范围精确查询：404 才创建；创建遇到 409 就再查一次，查到才复用。没有键不按名称、SIS、描述或成员身份认领；子资源有映射但缺父资源映射时停止。
- PostgreSQL 和 SQLite 的 fork 迁移 `000005_resource_external_ids` 只对 `external_id IS NOT NULL AND deleted_at IS NULL` 的行建唯一索引。并发创建不会重复，软删除后可以用原键重建。先部署 WeKnora，再切换 daemon；不回填旧资源。

接口和权限见[供给 API 手册](../provisioning-service/api-reference.md)，排障见[恢复手册](../provisioning-service/recovery-playbook.md)。

## 为什么不用其他方案

- 名称永久保留 `course-<id>` 不便阅读；先建再改名只保护改名前的窗口。描述也可编辑、不唯一，数据源甚至没有描述字段。
- 单独生成 UUID 要额外保存；现有课程 ID 已稳定，写入又受限。请求级 `Idempotency-Key` 还要保存并重放请求结果，而这里需要的是日后仍能找回资源。
- 只给工作区加键，知识库和数据源仍可能在创建成功、映射写回前失联。
