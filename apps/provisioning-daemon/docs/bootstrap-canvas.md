# bootstrap-canvas 使用说明

开发夹具工具：按 JSON spec 在 Canvas 中创建（或复用已有的）用户、课程与选课记录，
供 `grant` / `watch` 流程联调。需要 admin access token（`CANVAS_ADMIN_TOKEN`）。

```sh
pnpm --filter @sjtu-knowledge/provisioning-daemon cli bootstrap-canvas spec.json
```

## 幂等性

- 用户按 `sisId`（写入 login 的 `sis_user_id`，即 `pseudonym[sis_user_id]`；Canvas 的
  `user` 对象不接受 `sis_user_id`）查找，已存在则复用，不重复创建。
- 课程按 `code`（同时作为 `sis_course_id`）查找，已存在则复用。
- 重复运行收敛到同一组夹具；新建的用户/课程在结果中以 `created` 标记。
- 课程引用的用户邮箱必须出现在 `users` 中，否则报错。
- `password` 仅在创建用户时生效，复用已存在用户时不会重置。

## Spec 字段

```jsonc
{
  "accountId": 1,                 // 必需：Canvas account id（通常为 1）
  "termId": 123,                  // 可选：enrollment term id，创建课程时写入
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
      "teachers": ["t1@sjtu.edu.cn"],  // 教师邮箱列表 → TeacherEnrollment
      "students": ["s1@sjtu.edu.cn"]   // 学生邮箱列表 → StudentEnrollment
    }
  ]
}
```

`loadBootstrapSpec` 只做结构校验（必须有 `accountId`、`users`、`courses`），
字段缺失会在调用 Canvas 时报错。

## 输出

```
bootstrapped 2 users and 1 courses
```

字段缺失的具体错误由 Canvas API 返回；创建的选课一律为 `active` 状态。
