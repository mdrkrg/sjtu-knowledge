import type { GrantStatus } from "@sjtu-knowledge/provisioning-core";
import { Title } from "@solidjs/meta";
import { createResource, createSignal, For, onMount, Show } from "solid-js";
import { pauseStatus, StatusBadge, workspaceStatus } from "@/components/course-status";
import { Alert, Button } from "@/components/ui";

interface CourseSummary {
  courseId: number;
  courseName: string;
  courseCode: string;
  status: GrantStatus;
  termName: string | null;
  activeStudents: number;
  leftStudents: number;
  lastSyncError: string | null;
  syncPausedAt: string | null;
  syncPausedBy: string | null;
  syncPauseReason: string | null;
  activeTeacherCount: number;
  tenantId: string | null;
  kbId: string | null;
  dsId: string | null;
}

export default function AdminCourses() {
  const [mounted, setMounted] = createSignal(false);
  onMount(() => setMounted(true));
  const [courses, { refetch }] = createResource(mounted, async () => {
    const response = await fetch("/api/admin/courses");
    if (response.status === 401) throw new Error("请先使用 Canvas 登录。");
    if (response.status === 403) throw new Error("当前 Canvas 邮箱没有管理员权限。");
    if (!response.ok) throw new Error("无法加载供给状态，请稍后重试。");
    return (await response.json()) as { courses: CourseSummary[] };
  });
  const [busyCourseId, setBusyCourseId] = createSignal<number>();
  const [message, setMessage] = createSignal<string>();
  const setPaused = async (course: CourseSummary) => {
    setBusyCourseId(course.courseId);
    const action = course.syncPausedAt ? "resume" : "pause";
    try {
      const response = await fetch(`/api/courses/${course.courseId}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Course-Management-As": "admin" },
        body: JSON.stringify({ action }),
      });
      setMessage(response.ok ? "同步控制已更新。" : "操作失败，请刷新后重试。");
      await refetch();
    } catch {
      setMessage("操作失败，请刷新后重试。");
    } finally {
      setBusyCourseId(undefined);
    }
  };
  return (
    <main>
      <Title>管理员课程中心</Title>
      <header class="page-header">
        <div>
          <p class="eyebrow">Provisioning Governance</p>
          <h1>管理员课程中心</h1>
          <p>全部本地 Course Workspace、同步控制和只读诊断。</p>
        </div>
        <a href="/admin">返回管理门户</a>
      </header>
      <Show when={message()}>
        <Alert tone="info">{message()}</Alert>
      </Show>
      <Show when={courses.error}>{(error) => <Alert tone="danger">{error().message}</Alert>}</Show>
      <Show when={!courses.error}>
        <Show when={!courses.loading} fallback={<p>加载中…</p>}>
          <For
            each={courses()?.courses}
            fallback={<section class="empty-state">暂无本地课程。</section>}
          >
            {(course) => (
              <article class="course-card">
                <header class="course-card__header">
                  <div>
                    <h3>{course.courseName || `Canvas 课程 ${course.courseId}`}</h3>
                    <p>
                      {course.courseCode || "未记录 code"} · Canvas #{course.courseId} ·{" "}
                      {course.termName ?? "未标记学期"}
                    </p>
                  </div>
                  <div class="course-card__links">
                    <a href={`/admin/courses/${course.courseId}/roster`}>查看成员快照</a>
                    <a href={`/admin/courses/${course.courseId}`}>查看诊断</a>
                  </div>
                </header>
                <div class="status-grid">
                  <div class="status-cell">
                    <span>课程空间</span>
                    <StatusBadge
                      status={workspaceStatus(
                        course.status,
                        Boolean(course.tenantId && course.kbId && course.dsId),
                      )}
                    />
                  </div>
                  <div class="status-cell">
                    <span>同步控制</span>
                    <StatusBadge status={pauseStatus(Boolean(course.syncPausedAt))} />
                    <small>{course.syncPausedBy ?? "—"}</small>
                  </div>
                  <div class="status-cell">
                    <span>有效教师</span>
                    <strong>{course.activeTeacherCount}</strong>
                  </div>
                  <div class="status-cell">
                    <span>学生</span>
                    <strong>
                      {course.activeStudents} active / {course.leftStudents} left
                    </strong>
                  </div>
                </div>
                <Show when={course.lastSyncError}>
                  <Alert tone="danger">
                    <strong>待处理失败</strong>
                    <span>{course.lastSyncError}</span>
                  </Alert>
                </Show>
                <footer class="course-actions">
                  <Button
                    loading={busyCourseId() === course.courseId}
                    disabled={course.status !== "active"}
                    onClick={() => void setPaused(course)}
                  >
                    {course.syncPausedAt ? "恢复同步" : "暂停同步"}
                  </Button>
                </footer>
              </article>
            )}
          </For>
        </Show>
      </Show>
    </main>
  );
}
