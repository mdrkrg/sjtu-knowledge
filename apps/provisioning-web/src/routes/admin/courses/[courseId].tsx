import { Title } from "@solidjs/meta";
import { createResource, For, Show } from "solid-js";

export default function AdminCourseDetail(props: { params: { courseId: string } }) {
  const [detail] = createResource(async () => {
    const response = await fetch(`/api/admin/courses/${props.params.courseId}`);
    if (!response.ok) throw new Error("无法加载课程详情");
    return response.json() as Promise<{
      grant: { status: string; lastSyncError: string | null } | null;
      teachers: Array<{ teacherEmail: string; role: string; status: string }>;
      roster: Array<{ status: string; error: string | null; runAt: string }>;
      dlq: Array<{ id: number; operation: string; error: string | null; retries: number }>;
    }>;
  });
  return (
    <main>
      <Title>课程详情</Title>
      <nav>
        <h1>课程 {props.params.courseId}</h1>
        <a href="/admin/courses">返回课程列表</a>
      </nav>
      <Show when={detail()}>
        {(value) => (
          <>
            <section class="card">
              <h2>{value().grant?.status ?? "不存在"}</h2>
              <p>{value().grant?.lastSyncError ?? "无最近错误"}</p>
            </section>
            <section class="card">
              <h2>教师</h2>
              <For each={value().teachers}>
                {(teacher) => (
                  <p>
                    {teacher.teacherEmail} · {teacher.role} · {teacher.status}
                  </p>
                )}
              </For>
            </section>
            <section class="card">
              <h2>名单同步</h2>
              <For each={value().roster}>
                {(entry) => (
                  <p>
                    {entry.runAt} · {entry.status} · {entry.error ?? "成功"}
                  </p>
                )}
              </For>
            </section>
            <section class="card">
              <h2>DLQ</h2>
              <For each={value().dlq}>
                {(entry) => (
                  <p>
                    {entry.operation} · {entry.error ?? "无错误"} · retries {entry.retries}
                  </p>
                )}
              </For>
            </section>
          </>
        )}
      </Show>
    </main>
  );
}
