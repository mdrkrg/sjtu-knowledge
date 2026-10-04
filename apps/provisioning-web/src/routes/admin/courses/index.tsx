import type { GrantStatus } from "@sjtu-knowledge/provisioning-core";
import { Title } from "@solidjs/meta";
import { createMemo, createResource, createSignal, For, onMount, Show } from "solid-js";
import {
  pauseStatus,
  StatusBadge,
  syncErrorView,
  workspaceStatus,
} from "@/components/course-status";
import { Alert, Button } from "@/components/ui";
import { courseActionErrorMessageFromResponse } from "@/shared/course-center";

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

interface CoursePage {
  courses: CourseSummary[];
  page: number;
  pageSize: number;
  total: number;
}

export default function AdminCourses() {
  const [mounted, setMounted] = createSignal(false);
  onMount(() => setMounted(true));
  const [page, setPage] = createSignal(1);
  const query = createMemo(() => (mounted() ? page() : null));
  const [courses, { refetch }] = createResource(query, async (pageNumber) => {
    if (pageNumber === null) return undefined;
    const response = await fetch(`/api/admin/courses?page=${pageNumber}`);
    if (response.status === 401) throw new Error("请先使用 Canvas 登录。");
    if (response.status === 403) throw new Error("当前 Canvas 邮箱没有管理员权限。");
    if (!response.ok) throw new Error("无法加载供给状态，请稍后重试。");
    return (await response.json()) as CoursePage;
  });
  const pageCount = () => {
    const value = courses();
    return value ? Math.max(1, Math.ceil(value.total / value.pageSize)) : 1;
  };
  const [busyCourseId, setBusyCourseId] = createSignal<number>();
  const [message, setMessage] = createSignal<{ tone: "info" | "danger"; text: string }>();
  const setPaused = async (course: CourseSummary) => {
    setBusyCourseId(course.courseId);
    const action = course.syncPausedAt ? "resume" : "pause";
    try {
      const response = await fetch(`/api/courses/${course.courseId}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Course-Management-As": "admin" },
        body: JSON.stringify({ action }),
      });
      setMessage(
        response.ok
          ? { tone: "info", text: "同步控制已更新。" }
          : { tone: "danger", text: await courseActionErrorMessageFromResponse(response) },
      );
      await refetch();
    } catch {
      setMessage({ tone: "danger", text: "网络异常，同步控制没有更新。请刷新后重试。" });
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
      <Show when={message()}>{(value) => <Alert tone={value().tone}>{value().text}</Alert>}</Show>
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
                    <StatusBadge
                      status={pauseStatus(course.status, Boolean(course.syncPausedAt))}
                    />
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
                  {(error) => {
                    const view = syncErrorView(course.status);
                    return (
                      <Alert tone={view.tone}>
                        <strong>{view.label}</strong>
                        <span>{error()}</span>
                      </Alert>
                    );
                  }}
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
          <Show when={(courses()?.courses.length ?? 0) > 0}>
            <nav class="roster-pagination" aria-label="课程分页">
              <Button
                type="button"
                tone="quiet"
                disabled={page() <= 1}
                onClick={() => setPage(page() - 1)}
              >
                上一页
              </Button>
              <span>
                第 {page()} / {pageCount()} 页，共 {courses()?.total ?? 0} 门
              </span>
              <Button
                type="button"
                tone="quiet"
                disabled={page() >= pageCount()}
                onClick={() => setPage(page() + 1)}
              >
                下一页
              </Button>
            </nav>
          </Show>
        </Show>
      </Show>
    </main>
  );
}
