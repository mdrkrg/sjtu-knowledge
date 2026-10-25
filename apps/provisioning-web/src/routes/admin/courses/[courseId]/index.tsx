import type { GrantStatus } from "@sjtu-knowledge/provisioning-core";
import { Title } from "@solidjs/meta";
import { A } from "@solidjs/router";
import RefreshCw from "lucide-solid/icons/refresh-cw";
import { createResource, createSignal, For, onMount, Show } from "solid-js";
import { css } from "styled-system/css";
import {
  authorizationStatus,
  contentStatus,
  dlqDisposition,
  type GrantRetryState,
  managementRetries,
  retryDisposition,
  rosterStatus,
  StatusBadge,
  syncErrorView,
  workspaceStatus,
} from "@/components/course-status";
import { Alert, Button } from "@/components/ui";
import { apiUrl } from "@/lib/http";
import { courseActionErrorMessage } from "@/shared/course-center";
import { styles } from "@/styles/ui";

interface CourseDiagnostics {
  grant:
    | ({
        status: GrantStatus;
        courseName: string;
        courseCode: string;
        lastSyncError: string | null;
        tenantId: string | null;
        kbId: string | null;
        dsId: string | null;
      } & GrantRetryState)
    | null;
  teachers: Array<{
    teacherEmail: string;
    status: string;
    revokeAttempts: number;
    revokeNextRetryAt: string | null;
    revokeExhaustedAt: string | null;
    revokeLastError: string | null;
  }>;
  roster: Array<{ status: string; error: string | null; runAt: string }>;
  content: Array<{
    status: string;
    error: string | null;
    startedAt: string;
    finishedAt: string | null;
  }>;
  dlq: Array<{
    id: number;
    operation: string;
    error: string | null;
    retries: number;
    nextRetryAt: string;
    createdAt: string;
  }>;
}

/** Failures are values so every reader can render a recoverable error. */
type DetailState =
  | { kind: "ready"; diagnostics: CourseDiagnostics }
  | { kind: "failed"; message: string };

function isReady(state: DetailState): state is Extract<DetailState, { kind: "ready" }> {
  return state.kind === "ready";
}

const COURSE_MISSING_MESSAGE = "门户中没有这门课程。它可能已被移除，或尚未开通服务。";

/** The detail endpoint answers 400 (a bad course id) and 403 (not an admin)
 * outside the course API's error table, so the status maps to copy; the rest
 * goes through the shared table like every other course-page failure. */
function detailErrorMessage(status: number, code: string | undefined): string {
  if (status === 403) return "当前 Canvas 邮箱没有管理员权限。";
  if (status === 400) return "课程编号无效，请从课程列表重新进入。";
  return courseActionErrorMessage(status, code);
}

/** The endpoint answers 200 with an empty record for a course the portal does
 * not know, so a stale link would otherwise render a plausible "awaiting
 * provisioning" page instead of saying the course is gone. */
function isUnknownCourse(diagnostics: CourseDiagnostics): boolean {
  return (
    diagnostics.grant === null &&
    diagnostics.teachers.length === 0 &&
    diagnostics.roster.length === 0 &&
    diagnostics.content.length === 0 &&
    diagnostics.dlq.length === 0
  );
}

export default function AdminCourseDetail(props: { params: { courseId: string } }) {
  const [mounted, setMounted] = createSignal(false);
  onMount(() => setMounted(true));
  // Relative API requests need the browser's origin and session cookie. Track
  // the route id as well: client navigation can reuse this component.
  const [detail, { refetch }] = createResource(
    () => mounted() && props.params.courseId,
    async (courseId): Promise<DetailState> => {
      try {
        const response = await fetch(apiUrl(`admin/courses/${courseId}`));
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null;
          return { kind: "failed", message: detailErrorMessage(response.status, body?.error) };
        }
        const diagnostics = (await response.json()) as CourseDiagnostics;
        if (isUnknownCourse(diagnostics)) {
          return { kind: "failed", message: COURSE_MISSING_MESSAGE };
        }
        return { kind: "ready", diagnostics };
      } catch {
        return { kind: "failed", message: "网络异常，无法加载课程诊断。请刷新后重试。" };
      }
    },
  );
  const diagnostics = () => {
    const state = detail();
    return state && isReady(state) ? state.diagnostics : undefined;
  };
  const failure = () => {
    const state = detail();
    return state && !isReady(state) ? state.message : undefined;
  };
  return (
    <main class={css(styles.main)}>
      <Title>课程诊断</Title>
      <header class={css(styles.pageHeader)}>
        <div class={css(styles.shrink)}>
          <h1 class={css(styles.pageTitle)}>课程 {props.params.courseId}</h1>
          <p class={css(styles.pageDescription)}>供给、内容同步、成员同步和 DLQ 只读状态。</p>
        </div>
        <div class={css(styles.cardLinks)}>
          <A href={`/admin/courses/${props.params.courseId}/roster`}>查看成员快照</A>
          <A href="/admin/courses">返回课程列表</A>
        </div>
      </header>
      <Show when={!mounted() || detail.loading}>
        <p class={css(styles.muted)} role="status">
          加载课程诊断…
        </p>
      </Show>
      <Show when={failure()}>
        {(message) => (
          <Alert tone="danger">
            <strong>无法加载课程诊断</strong>
            <span>{message()}</span>
            <Button tone="quiet" css={styles.alertAction} onClick={() => void refetch()}>
              <RefreshCw size={17} /> 重试
            </Button>
          </Alert>
        )}
      </Show>
      <Show when={diagnostics()}>
        {(value) => (
          <>
            <section class={css(styles.card)}>
              <h2 class={css(styles.sectionTitle)}>
                {value().grant?.courseName || `Canvas 课程 ${props.params.courseId}`}
              </h2>
              <p>{value().grant?.courseCode || "未记录 code"}</p>
              <StatusBadge
                status={workspaceStatus(
                  value().grant?.status ?? null,
                  Boolean(value().grant?.tenantId && value().grant?.kbId && value().grant?.dsId),
                )}
              />
              <Show when={value().grant?.lastSyncError}>
                <Alert tone={syncErrorView(value().grant?.status ?? null).tone}>
                  {value().grant?.lastSyncError}
                </Alert>
              </Show>
            </section>
            <Show when={value().grant}>
              {(grant) => (
                <Show when={managementRetries(grant()).length > 0}>
                  <section class={css(styles.card)}>
                    <h2 class={css(styles.sectionTitle)}>管理操作重试（只读）</h2>
                    <p>由 daemon 收敛循环在实体上重试；已耗尽的需运维人工处理。</p>
                    <For each={managementRetries(grant())}>
                      {(retry) => (
                        <Alert tone="warning">
                          <strong>{retry.label}</strong>
                          <StatusBadge status={retryDisposition(retry.exhaustedAt)} />
                          <span>attempts {retry.attempts}</span>
                          <span>next {retry.nextRetryAt ?? "—"}</span>
                          <Show when={retry.lastError}>
                            <span>{retry.lastError}</span>
                          </Show>
                        </Alert>
                      )}
                    </For>
                  </section>
                </Show>
              )}
            </Show>
            <section class={css(styles.card)}>
              <h2 class={css(styles.sectionTitle)}>教师授权</h2>
              <For each={value().teachers} fallback={<p>无记录</p>}>
                {(teacher) => (
                  <p>
                    {teacher.teacherEmail} ·{" "}
                    <StatusBadge status={authorizationStatus(teacher.status)} />
                    <Show when={teacher.revokeExhaustedAt}>
                      <StatusBadge status={retryDisposition(teacher.revokeExhaustedAt)} />
                    </Show>
                    <Show when={teacher.revokeLastError}>
                      <span> {teacher.revokeLastError}</span>
                    </Show>
                  </p>
                )}
              </For>
            </section>
            <section class={css(styles.card)}>
              <h2 class={css(styles.sectionTitle)}>内容同步</h2>
              <For each={value().content} fallback={<p>尚未开始</p>}>
                {(entry) => (
                  <p>
                    <StatusBadge status={contentStatus(entry.status)} />{" "}
                    {entry.finishedAt ?? entry.startedAt} {entry.error ?? ""}
                  </p>
                )}
              </For>
            </section>
            <section class={css(styles.card)}>
              <h2 class={css(styles.sectionTitle)}>成员同步</h2>
              <For each={value().roster} fallback={<p>尚无记录</p>}>
                {(entry) => (
                  <p>
                    <StatusBadge status={rosterStatus(entry.status)} /> {entry.runAt}{" "}
                    {entry.error ?? ""}
                  </p>
                )}
              </For>
            </section>
            <section class={css(styles.card)}>
              <h2 class={css(styles.sectionTitle)}>DLQ（只读）</h2>
              <p>恢复由运维人员通过 daemon 命令受控执行。Portal 不调度或执行重放。</p>
              <For each={value().dlq} fallback={<p>无待处理条目</p>}>
                {(entry) => (
                  <Alert tone="warning">
                    <strong>{entry.operation}</strong>
                    <StatusBadge status={dlqDisposition(entry.error)} />
                    <span>{failureCategory(entry.operation)}</span>
                    <span>retries {entry.retries}</span>
                    <span>next {entry.nextRetryAt}</span>
                    <span>created {entry.createdAt}</span>
                    <Show when={entry.error}>
                      <span>{entry.error}</span>
                    </Show>
                  </Alert>
                )}
              </For>
            </section>
          </>
        )}
      </Show>
    </main>
  );
}

function failureCategory(operation: string): string {
  if (operation.includes("member") || operation.includes("roster")) return "成员收敛失败";
  if (operation.includes("delete")) return "删除失败";
  return "供给失败";
}
