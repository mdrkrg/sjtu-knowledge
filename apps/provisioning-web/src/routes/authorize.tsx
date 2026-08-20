import { Title } from "@solidjs/meta";
import { createResource, createSignal, For, onMount, Show } from "solid-js";
import { z } from "zod";

const coursesSchema = z.object({
  courses: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      code: z.string(),
      workflowState: z.string(),
      termName: z.string().nullable(),
    }),
  ),
});

export default function Authorize() {
  const [mounted, setMounted] = createSignal(false);
  onMount(() => setMounted(true));
  const [courses] = createResource(mounted, async () => {
    const response = await fetch("/api/authorize/courses");
    if (response.status === 409) return [];
    if (!response.ok) throw new Error("无法加载 Canvas 课程");
    return coursesSchema.parse(await response.json()).courses;
  });
  const [selected, setSelected] = createSignal<number[]>([]);
  const [submitted, setSubmitted] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const toggle = (courseId: number) =>
    setSelected((current) =>
      current.includes(courseId) ? current.filter((id) => id !== courseId) : [...current, courseId],
    );
  const confirm = async () => {
    setError(undefined);
    const response = await fetch("/api/authorize/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ courseIds: selected(), policyVersion: "2026-08" }),
    });
    if (!response.ok) {
      setError("课程状态已变化，请刷新后重试。");
      return;
    }
    setSubmitted(true);
  };
  return (
    <main>
      <Title>选择 Canvas 课程</Title>
      <nav>
        <h1>选择 Canvas 课程</h1>
        <a href="/api/auth/canvas/start" target="_self">
          重新授权 Canvas
        </a>
        <a href="/courses">管理已授权课程</a>
      </nav>
      <section class="card">
        <Show when={!courses.loading} fallback={<p>加载课程中…</p>}>
          <Show
            when={(courses() ?? []).length > 0}
            fallback={<p>尚未完成 Canvas 授权，或没有可供给课程。</p>}
          >
            <fieldset>
              <legend>选择要供给的课程</legend>
              <For each={courses()}>
                {(course) => (
                  <label>
                    <input
                      type="checkbox"
                      checked={selected().includes(course.id)}
                      onChange={() => toggle(course.id)}
                    />
                    {course.name}（{course.code}，{course.termName ?? "未标记学期"}）
                  </label>
                )}
              </For>
            </fieldset>
            <button type="button" disabled={selected().length === 0} onClick={() => void confirm()}>
              确认所选课程
            </button>
          </Show>
        </Show>
        <Show when={submitted()}>
          <p role="status">课程供给请求已接受，daemon 将在后台处理。</p>
        </Show>
        <Show when={error()}>
          <p role="alert">{error()}</p>
        </Show>
      </section>
    </main>
  );
}
