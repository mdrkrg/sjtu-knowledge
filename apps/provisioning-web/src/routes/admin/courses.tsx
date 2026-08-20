import { Title } from "@solidjs/meta";
import { createResource, createSignal, For, Show } from "solid-js";

interface CourseSummary {
  courseId: number;
  activeSyncTeacherEmail: string;
  status: string;
  termName: string | null;
  activeStudents: number;
  leftStudents: number;
  lastSyncError: string | null;
  syncPausedAt: string | null;
  syncPausedBy: string | null;
  syncPauseReason: string | null;
  activeTeacherCount: number;
}

export default function AdminCourses() {
  const [courses, { refetch }] = createResource(async () => {
    const response = await fetch("/api/admin/courses");
    if (!response.ok) throw new Error("无法加载供给状态");
    return (await response.json()) as { courses: CourseSummary[] };
  });
  const [message, setMessage] = createSignal<string>();
  const setPaused = async (course: CourseSummary) => {
    const action = course.syncPausedAt ? "resume" : "pause";
    const response = await fetch(`/api/courses/${course.courseId}/manage`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Course-Management-As": "admin",
      },
      body: JSON.stringify({ action }),
    });
    const result = (await response.json()) as { outcome?: string; error?: string };
    setMessage(response.ok ? `操作已接受：${result.outcome}` : `操作失败：${result.error}`);
    await refetch();
  };
  return (
    <main>
      <Title>课程供给状态</Title>
      <nav>
        <h1>课程供给状态</h1>
        <a href="/">返回门户</a>
      </nav>
      <Show when={!courses.loading} fallback={<p>加载中…</p>}>
        <section class="card">
          <table>
            <thead>
              <tr>
                <th>课程</th>
                <th>状态</th>
                <th>同步</th>
                <th>有效教师</th>
                <th>学生</th>
                <th>错误</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <For each={courses()?.courses}>
                {(course) => (
                  <tr>
                    <td>
                      <a href={`/admin/courses/${course.courseId}`}>{course.courseId}</a>
                      <br />
                      {course.termName ?? "未标记学期"}
                    </td>
                    <td>{course.status}</td>
                    <td>{course.syncPausedAt ? `已暂停（${course.syncPausedBy}）` : "运行中"}</td>
                    <td>{course.activeTeacherCount}</td>
                    <td>
                      {course.activeStudents} active / {course.leftStudents} left
                    </td>
                    <td>{course.lastSyncError ?? "—"}</td>
                    <td>
                      <button
                        type="button"
                        disabled={course.status !== "active"}
                        onClick={() => void setPaused(course)}
                      >
                        {course.syncPausedAt ? "恢复同步" : "暂停同步"}
                      </button>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </section>
      </Show>
      <Show when={message()}>
        <p role="status">{message()}</p>
      </Show>
    </main>
  );
}
