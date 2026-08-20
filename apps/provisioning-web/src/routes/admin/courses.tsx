import { Title } from "@solidjs/meta";
import { createResource, For, Show } from "solid-js";

interface CourseSummary {
  courseId: number;
  activeSyncTeacherEmail: string;
  status: string;
  termName: string | null;
  activeStudents: number;
  leftStudents: number;
  lastSyncError: string | null;
}

export default function AdminCourses() {
  const [courses] = createResource(async () => {
    const response = await fetch("/api/admin/courses");
    if (!response.ok) throw new Error("无法加载供给状态");
    return (await response.json()) as { courses: CourseSummary[] };
  });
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
                <th>教师</th>
                <th>学生</th>
                <th>错误</th>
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
                    <td>{course.activeSyncTeacherEmail}</td>
                    <td>
                      {course.activeStudents} active / {course.leftStudents} left
                    </td>
                    <td>{course.lastSyncError ?? "—"}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </section>
      </Show>
    </main>
  );
}
