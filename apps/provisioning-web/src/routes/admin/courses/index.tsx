import type { GrantStatus } from "@sjtu-knowledge/provisioning-core";
import { Title } from "@solidjs/meta";
import { A } from "@solidjs/router";
import { createMemo, createResource, createSignal, For, onMount, Show } from "solid-js";
import { css } from "styled-system/css";
import {
  pauseStatus,
  StatusBadge,
  syncErrorView,
  workspaceStatus,
} from "@/components/course-status";
import { Alert, Button } from "@/components/ui";
import { apiUrl } from "@/lib/http";
import { courseActionErrorMessageFromResponse } from "@/shared/course-center";
import { styles } from "@/styles/ui";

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

type CoursePageState = { kind: "ready"; page: CoursePage } | { kind: "failed"; message: string };

export default function AdminCourses() {
  const [mounted, setMounted] = createSignal(false);
  onMount(() => setMounted(true));
  const [page, setPage] = createSignal(1);
  const query = createMemo(() => (mounted() ? page() : null));
  // Keep data and errors in the same resource: Solid discards stale results,
  // but cannot discard side effects from an older overlapping refresh.
  const [result, { refetch }] = createResource(
    query,
    async (pageNumber): Promise<CoursePageState> => {
      try {
        const response = await fetch(apiUrl(`admin/courses?page=${pageNumber}`));
        if (!response.ok) {
          return {
            kind: "failed",
            message:
              response.status === 401
                ? "请先使用 Canvas 登录。"
                : response.status === 403
                  ? "当前 Canvas 邮箱没有管理员权限。"
                  : "无法加载供给状态，请稍后重试。",
          };
        }
        return { kind: "ready", page: (await response.json()) as CoursePage };
      } catch {
        return { kind: "failed", message: "网络异常，无法加载课程列表。请重试。" };
      }
    },
  );
  const courses = () => {
    const value = result();
    return value?.kind === "ready" ? value.page : undefined;
  };
  const loadError = () => {
    const value = result();
    return value?.kind === "failed" ? value.message : undefined;
  };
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
      const response = await fetch(apiUrl(`courses/${course.courseId}/manage`), {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Course-Management-As": "admin" },
        body: JSON.stringify({ action }),
      });
      setMessage(
        response.ok
          ? { tone: "info", text: "同步控制已更新。" }
          : { tone: "danger", text: await courseActionErrorMessageFromResponse(response) },
      );
      // Refresh failures have their own state and cannot erase a confirmed
      // management result. The resource resolves even when the GET fails.
      await refetch();
    } catch {
      setMessage({ tone: "danger", text: "网络异常，未能确认这项操作的结果。请刷新状态后再试。" });
    } finally {
      setBusyCourseId(undefined);
    }
  };
  return (
    <main class={css(styles.main)}>
      <Title>管理员课程中心</Title>
      <header class={css(styles.pageHeader)}>
        <div class={css(styles.shrink)}>
          <h1 class={css(styles.pageTitle)}>管理员课程中心</h1>
          <p class={css(styles.pageDescription)}>全部本地 Course Workspace、同步控制和只读诊断。</p>
        </div>
        <div class={css(styles.cardLinks)}>
          <Button tone="quiet" onClick={() => void refetch()}>
            刷新状态
          </Button>
          <A href="/admin">返回管理门户</A>
        </div>
      </header>
      <Show when={message()}>{(value) => <Alert tone={value().tone}>{value().text}</Alert>}</Show>
      <Show when={loadError()}>
        {(error) => (
          <Alert tone="danger">
            <span>{error()}</span>
            <Button tone="quiet" css={styles.alertAction} onClick={() => void refetch()}>
              重试
            </Button>
          </Alert>
        )}
      </Show>
      <Show when={!loadError()}>
        <Show when={!result.loading} fallback={<p>加载中…</p>}>
          <For
            each={courses()?.courses}
            fallback={<section class={css(styles.card)}>暂无本地课程。</section>}
          >
            {(course) => (
              <article class={css(styles.card)}>
                <header class={css(styles.cardHeader)}>
                  <div class={css(styles.shrink)}>
                    <h3 class={css(styles.cardTitle)}>
                      {course.courseName || `Canvas 课程 ${course.courseId}`}
                    </h3>
                    <p class={css(styles.muted)}>
                      {course.courseCode || "未记录 code"} · Canvas #{course.courseId} ·{" "}
                      {course.termName ?? "未标记学期"}
                    </p>
                  </div>
                  <div class={css(styles.cardLinks)}>
                    <A href={`/admin/courses/${course.courseId}/roster`}>查看成员快照</A>
                    <A href={`/admin/courses/${course.courseId}`}>查看诊断</A>
                  </div>
                </header>
                <div class={css(styles.statusGrid, styles.adminStatusGrid)}>
                  <div class={css(styles.statusCell)}>
                    <span class={css(styles.statusLabel)}>课程空间</span>
                    <StatusBadge
                      status={workspaceStatus(
                        course.status,
                        Boolean(course.tenantId && course.kbId && course.dsId),
                      )}
                    />
                  </div>
                  <div class={css(styles.statusCell)}>
                    <span class={css(styles.statusLabel)}>同步控制</span>
                    <StatusBadge
                      status={pauseStatus(course.status, Boolean(course.syncPausedAt))}
                    />
                    <small class={css(styles.statusTime)}>{course.syncPausedBy ?? "—"}</small>
                  </div>
                  <div class={css(styles.statusCell)}>
                    <span class={css(styles.statusLabel)}>有效教师</span>
                    <strong>{course.activeTeacherCount}</strong>
                  </div>
                  <div class={css(styles.statusCell)}>
                    <span class={css(styles.statusLabel)}>学生</span>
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
                <footer class={css(styles.actions, styles.courseActions)}>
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
            <nav class={css(styles.nav, styles.pagination)} aria-label="课程分页">
              <Button
                type="button"
                tone="quiet"
                disabled={page() <= 1}
                onClick={() => setPage(page() - 1)}
              >
                上一页
              </Button>
              <span class={css(styles.muted)}>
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
