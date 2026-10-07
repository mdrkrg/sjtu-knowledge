# bootstrap-canvas 使用说明

开发夹具工具：按 JSON spec 在当前配置的 Canvas 中创建或复用用户、课程与选课记录，
供 `grant` / `watch` 联调。使用 dev mode；执行前确认实例和 `CANVAS_ADMIN_TOKEN`。

```sh
pnpm --filter @sjtu-knowledge/provisioning-daemon cli --mode dev bootstrap-canvas spec.json
```

## 幂等性

- 用户按 `sisId`（写入 login 的 `sis_user_id`，即 `pseudonym[sis_user_id]`；Canvas 的
  `user` 对象不接受 `sis_user_id`）查找，已存在则复用，不重复创建。
- 课程按 `code`（同时作为 `sis_course_id`）查找，已存在则复用。
- term 按 `sisTermId` 查找（缺省按 `name`），已存在则复用，不存在则创建；课程通过
  `term` 键引用 spec 中声明的 term。
- 重复运行收敛到同一组夹具；新建的 term/用户/课程在结果中以 `created` 标记。
- 课程引用的用户邮箱必须出现在 `users` 中，否则报错；`term` 键必须出现在 `terms` 中。
- `password` 仅在创建用户时生效，复用已存在用户时不会重置。

## Spec 字段

```jsonc
{
  "accountId": 1,                 // 必需：Canvas account id（通常为 1）
  "terms": [                      // 可选：需要创建的 term（缺省时课程挂默认 term）
    {
      "key": "2026-autumn",       // 课程引用用的稳定键，不会发给 Canvas
      "name": "2026 Autumn",      // term 名称
      "sisTermId": "2026-autumn", // 可选：SIS id，作为幂等查找键
      "startAt": "2026-09-01T00:00:00Z",  // 可选：ISO 8601
      "endAt": "2026-12-31T00:00:00Z"     // 可选：ISO 8601
    }
  ],
  "users": [
    {
      "kind": "teacher",          // "teacher" | "student"，仅作标记，不影响行为
      "email": "t1@sjtu.edu.cn",
      "sisId": "SIS-1001",
      "name": "T1 老师",
      "loginId": "t1",            // 登录名（pseudonym unique_id）
      "password": "secret"        // 可选：登录密码，缺省由 Canvas 生成
    }
  ],
  "courses": [
    {
      "name": "数据结构",          // 课程名
      "code": "CS101",            // 课程代码，作为 SIS id，也是幂等键
      "term": "2026-autumn",      // 可选：terms 中声明的 key
      "teachers": ["t1@sjtu.edu.cn"],  // 教师邮箱列表 → TeacherEnrollment
      "students": ["s1@sjtu.edu.cn"]   // 学生邮箱列表 → StudentEnrollment
    }
  ]
}
```

`loadBootstrapSpec` 只做结构校验（必须有 `accountId`、`users`、`courses`），
字段缺失会在调用 Canvas 时报错。term 不存在于实例时会先创建（`POST /api/v1/accounts/:id/terms`），
因此 `termId` 这类实例相关的数字 id 不再需要出现在 spec 中。

## 输出

```
bootstrapped 2 users, 1 courses, and 1 terms
```

字段缺失的具体错误由 Canvas API 返回；创建的选课一律为 `active` 状态。
