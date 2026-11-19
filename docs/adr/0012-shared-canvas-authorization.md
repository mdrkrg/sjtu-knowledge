# 多个服务共用一份 Canvas 教师授权

**决策：保留教师一次授权，允许 Portal、daemon 和 WeKnora 按需刷新同一份 Canvas 凭证。** 本决策只取代 [ADR 0001](0001-independent-provisioning-portal.md) 中由 daemon 独占刷新这一条。Portal 与 daemon 共用凭证库，WeKnora 持有 daemon 推送的副本；Portal 不负责向 WeKnora 推送。回写规则见 [数据库契约](../provisioning-service/db-schema.md#tokens--教师凭证vault)。

Canvas 的 confidential client 刷新时不轮换 refresh token，但会替换 access token。其他副本下次使用旧 token 时可能收到 401，需要再刷新一次；如果刷新撞在一起，重试也可能失败。我们预期这种冲突很少：Portal 由教师偶尔打开，daemon 与 WeKnora 也不是每次请求都刷新。普通过期不应要求教师重新授权。

## 未选方案与重评条件

- **daemon 独占刷新**：要真正独占，就不能再给 WeKnora refresh token。这会让内容同步依赖 daemon 及时续期和推送。仅在 Portal 与 daemon 之间加锁，也无法协调 WeKnora 的独立刷新。
- **拆分授权**：能隔离各方的续期，但会增加教师授权步骤和迁移成本。现阶段不为偶发的额外刷新引入这项成本。

如果刷新后重试仍频繁收到 401，或凭证互相失效反复导致内容同步失败，再考虑单一刷新者或拆分授权。
