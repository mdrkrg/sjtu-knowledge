# LTI redeem `roles`: string → JSON array 迁移说明

## 背景

WeKnora fork（`feat/lti-v3`）的 `POST /lti/tickets/redeem`（S2S，Bearer
`LTI_HANDOFF_SHARED_SECRET`）原先返回的 `roles` 是 **JSON 编码后的字符串**（Go 侧
`Ticket.Roles` 持久化形态直接透传）：

```json
{ "roles": "[\"urn:lti:role:ims/lis/learner\"]" }
```

空 roles 时为 `{ "roles": "" }`。这要求消费方二次解码。

现已改为 **JSON 数组**：

```json
{ "roles": ["urn:lti:role:ims/lis/learner"] }
```

空/非法值为 `[]`（不会是 `null`，也不会因此返回 500）。

## 对消费方的影响

消费方实现在 `apps/web/src/server/auth/lti/redeem.ts`：

- `redeemResponseSchema.roles` 是 `z.unknown().optional()`，随后交给
  `parseRoles(raw)`。
- 当前 `parseRoles`（约 26-35 行）只接受 **string**：
  `if (typeof raw !== "string") return [];`。
  这意味着服务端切成数组后，`parseRoles` 会静默返回 `[]`，**角色丢失**。

### 需要修改

1. `apps/web/src/server/auth/lti/redeem.ts`
   - schema 改为 `roles: z.array(z.string()).optional()`。
   - `parseRoles` 只接受数组，缺失时为 `[]`：

   ```ts
   function parseRoles(raw: string[] | undefined): string[] {
     return raw ?? [];
   }
   ```

   服务端保证空/非法值为 `[]`，因此不再兼容旧字符串形态：若返回字符串，schema
   校验失败并按 `lti_provider_unavailable` 处理。

2. `apps/web/src/server/auth/lti/redeem.test.ts`
   - `redeemBody()` 的 `roles` 由字符串改为 `["urn:lti:role:ims/lis/learner"]`。
   - 保留 absent/空数组用例（断言 `[]`），并新增旧字符串形态被拒的用例。

3. `e2e/fakes/weknora.ts`
   - `FakeWeknoraTicket.roles` 类型与 `mintTicket` 签名改为 `string[]`，直接存储数组；
     `handleRedeem` 的 `roles: ticket.roles` 随之返回数组，与真实服务端一致。

## 风险与上线顺序

- `roles` 目前**在消费方未被真正使用**：`handoff.ts` 的 `consumeLtiTicket` 只取
  `userId / accessToken / refreshToken / contextId`，从不读取 `redeemed.roles`。
  因此即使两端短暂不一致（`roles` 静默变 `[]`），当前也**无功能影响**，只是单测/e2e
  会失败。
- 采用**直接切数组、不兼容字符串**：消费方与（fake 替身的）服务端同步更新；
  窗口期内旧字符串会被判为无效响应（`lti_provider_unavailable`），但 `roles`
  无下游消费，无功能影响。

## 关联

- 服务端变更：WeKnora `internal/lti/handlers.go` `Redeem`（`roles` 反序列化为
  `[]string`），`LTI-V3-REVIEW-FOLLOWUPS.md` #1。
- 403 错误码不变：`not_a_member` / `no_workspace` 仍由 redeem 返回，消费方
  `redeemErrorFor` 的映射无需改动。
