import type {
  CourseTeacherStatus,
  GrantStatus,
  RosterSyncStatus,
} from "@sjtu-knowledge/provisioning-core";
import { Title } from "@solidjs/meta";
import { createResource, createSignal, For, onMount, Show } from "solid-js";

interface CourseSummary {
  courseId: number;
  status: GrantStatus;
  termName: string | null;
  authorizationStatus: CourseTeacherStatus;
  syncPausedAt: string | null;
  syncPausedBy: string | null;
  syncPauseReason: string | null;
  lastSyncStatus: RosterSyncStatus | null;
  lastSyncAt: string | null;
}

export default function TeacherCourses() {
  const [mounted, setMounted] = createSignal(false);
  const [message, setMessage] = createSignal<string>();
  onMount(() => setMounted(true));
  const [courses, { refetch }] = createResource(mounted, async () => {
    const response = await fetch("/api/courses");
    if (response.status === 401) {
      window.location.assign("/api/auth/canvas/start");
      return { courses: [] };
    }
    if (!response.ok) throw new Error("无法加载已授权课程");
    return (await response.json()) as { courses: CourseSummary[] };
  });

  const act = async (course: CourseSummary, action: "pause" | "resume" | "revoke") => {
    let confirmDeletion = false;
    if (action === "revoke") {
      if (!window.confirm("确认撤销这门课程的授权？撤销后将失去管理员访问。")) return;
    }
    let response = await command(course.courseId, action, confirmDeletion);
    if (response.status === 409 && action === "revoke") {
      if (!window.confirm("这是最后一份有效授权。继续将永久删除课程 Workspace 和索引数据。"))
        return;
      confirmDeletion = true;
      response = await command(course.courseId, action, confirmDeletion);
    }
    const result = (await response.json()) as { outcome?: string; error?: string };
    setMessage(response.ok ? `操作已接受：${result.outcome}` : `操作失败：${result.error}`);
    await refetch();
  };

  return (
    <main>
      <Title>我的已授权课程</Title>
      <nav>
        <h1>我的已授权课程</h1>
        <a href="/authorize">授权更多课程</a>
      </nav>
      <Show when={!courses.loading} fallback={<p>加载中…</p>}>
        <For each={courses()?.courses} fallback={<section class="card">暂无已授权课程。</section>}>
          {(course) => (
            <section class="card">
              <h2>课程 {course.courseId}</h2>
              <p>
                {course.termName ?? "未标记学期"} · 供给 {course.status} · 授权{" "}
                {course.authorizationStatus}
              </p>
              <p>
                同步：{course.syncPausedAt ? "已暂停" : (course.lastSyncStatus ?? "尚无记录")}
                {course.lastSyncAt ? `（${new Date(course.lastSyncAt).toLocaleString()}）` : ""}
              </p>
              <Show when={course.syncPausedAt} keyed>
                {(pausedAt) => (
                  <p>
                    {course.syncPausedBy} 于 {new Date(pausedAt).toLocaleString()} 暂停
                    {course.syncPauseReason ? `：${course.syncPauseReason}` : ""}
                  </p>
                )}
              </Show>
              <div class="actions">
                <button
                  type="button"
                  disabled={course.status !== "active" || course.authorizationStatus !== "active"}
                  onClick={() => void act(course, course.syncPausedAt ? "resume" : "pause")}
                >
                  {course.syncPausedAt ? "恢复同步" : "暂停同步"}
                </button>
                <button
                  class="danger"
                  type="button"
                  disabled={course.authorizationStatus !== "active"}
                  onClick={() => void act(course, "revoke")}
                >
                  撤销授权
                </button>
              </div>
            </section>
          )}
        </For>
      </Show>
      <Show when={message()}>
        <p role="status">{message()}</p>
      </Show>
    </main>
  );
}

function command(courseId: number, action: string, confirmDeletion: boolean): Promise<Response> {
  return fetch(`/api/courses/${courseId}/manage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, confirmDeletion }),
  });
}
