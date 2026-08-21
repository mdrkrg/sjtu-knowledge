import { Title } from "@solidjs/meta";
import { Check, Copy, RefreshCw } from "lucide-solid";
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js";
import {
  authorizationStatus,
  contentStatus,
  rosterStatus,
  StatusBadge,
  type StatusView,
  syncControlStatus,
  workspaceStatus,
} from "@/components/course-status";
import { Alert, Button, ConfirmDialog } from "@/components/ui";
import {
  CONSENT_POLICY_VERSION,
  type TeacherCourseCenterResponse,
  type TeacherCourseSummary,
} from "@/shared/course-center";

type CourseAction =
  | "authorize"
  | "recover"
  | "reconnect"
  | "pause"
  | "resume"
  | "resync"
  | "revoke";

export default function TeacherCourses() {
  const [mounted, setMounted] = createSignal(false);
  const [intendedCourseId, setIntendedCourseId] = createSignal<number>();
  const [submitting, setSubmitting] = createSignal(false);
  const [pendingCourse, setPendingCourse] = createSignal<TeacherCourseSummary>();
  const [pendingAction, setPendingAction] = createSignal<CourseAction>();
  const [feedback, setFeedback] = createSignal<
    Record<number, { tone: "info" | "danger"; text: string }>
  >({});
  onMount(() => {
    const intended = new URLSearchParams(window.location.search).get("authorize");
    const courseId = intended ? Number(intended) : NaN;
    if (Number.isSafeInteger(courseId) && courseId > 0) setIntendedCourseId(courseId);
    setMounted(true);
  });
  const [center, { refetch }] = createResource(mounted, async () => {
    const response = await fetch("/api/courses");
    if (response.status === 401) {
      window.location.assign("/api/auth/canvas/start");
      return {
        courses: [],
        canvasConnection: "available",
        resumedCourseId: null,
      } as TeacherCourseCenterResponse;
    }
    if (!response.ok) throw new Error("无法加载课程中心");
    return (await response.json()) as TeacherCourseCenterResponse;
  });
  const groups = createMemo(() => {
    const values = center()?.courses ?? [];
    const terms = new Map<string, TeacherCourseSummary[]>();
    for (const course of values) {
      const term = course.termName ?? "未标记学期";
      const courses = terms.get(term) ?? [];
      courses.push(course);
      terms.set(term, courses);
    }
    return [...terms.entries()];
  });

  createEffect(() => {
    const courseId = intendedCourseId();
    const value = center();
    if (!courseId || !value || pendingCourse()) return;
    const course = value.courses.find((entry) => entry.courseId === courseId);
    if (!course) return;
    setPendingCourse(course);
    setPendingAction("authorize");
    setIntendedCourseId(undefined);
  });
  const begin = (course: TeacherCourseSummary, action: CourseAction) => {
    if (action === "reconnect") {
      window.location.assign(`/api/auth/canvas/start?courseId=${course.courseId}`);
      return;
    }
    setPendingCourse(course);
    setPendingAction(action);
  };
  const closeDialog = () => {
    if (!submitting()) setPendingCourse(undefined);
  };
  const submit = async () => {
    const course = pendingCourse();
    const action = pendingAction();
    if (!course || !action || action === "reconnect") return;
    setSubmitting(true);
    let response: Response;
    if (action === "authorize" || action === "recover") {
      response = await fetch("/api/authorize/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseIds: [course.courseId],
          policyVersion: CONSENT_POLICY_VERSION,
          recovery: action === "recover",
        }),
      });
      if (response.status === 409) {
        window.location.assign(`/api/auth/canvas/start?courseId=${course.courseId}`);
        return;
      }
    } else {
      response = await fetch(`/api/courses/${course.courseId}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
    }
    setSubmitting(false);
    setPendingAction(undefined);
    setPendingCourse(undefined);
    const message = response.ok
      ? action === "authorize" || action === "recover"
        ? action === "recover"
          ? "课程恢复请求已接受。"
          : "授权请求已接受。"
        : "操作已接受。"
      : await errorMessage(response);
    setFeedback((current) => ({
      ...current,
      [course.courseId]: { tone: response.ok ? "info" : "danger", text: message },
    }));
    await refetch();
  };

  return (
    <main>
      <Title>教师课程中心</Title>
      <header class="page-header">
        <div>
          <p class="eyebrow">Provisioning Portal</p>
          <h1>教师课程中心</h1>
          <p>在一个课程上下文中查看授权、课程空间、内容同步、成员同步与同步控制。</p>
        </div>
        <Button tone="quiet" onClick={() => void refetch()}>
          <RefreshCw size={17} /> 刷新状态
        </Button>
      </header>
      <Show when={center()?.canvasConnection === "unavailable"}>
        <Alert tone="warning">
          <strong>Canvas 连接失效</strong>
          <span>本地课程仍可查看；未授权课程暂不可见。</span>
          <a class="button button--primary" href="/api/auth/canvas/start">
            重新连接 Canvas
          </a>
        </Alert>
      </Show>
      <Show when={!center.loading} fallback={<p class="loading-state">加载课程中心…</p>}>
        <For each={groups()} fallback={<section class="empty-state">暂无课程。</section>}>
          {([term, courses]) => (
            <section class="term-group">
              <h2>{term}</h2>
              <For each={courses}>
                {(course) => (
                  <CourseCard
                    course={course}
                    begin={begin}
                    feedback={feedback()[course.courseId]}
                  />
                )}
              </For>
            </section>
          )}
        </For>
      </Show>
      <Show when={pendingCourse()} keyed>
        {(course) => (
          <ConfirmDialog
            open
            title={
              pendingAction() === "authorize"
                ? `授权 ${course.name}`
                : `${actionLabel(pendingAction())}？`
            }
            description={dialogDescription(course, pendingAction())}
            confirmLabel={
              pendingAction() === "authorize" ? "确认授权" : `确认${actionLabel(pendingAction())}`
            }
            dangerous={pendingAction() === "revoke"}
            loading={submitting()}
            onConfirm={() => void submit()}
            onClose={closeDialog}
          />
        )}
      </Show>
    </main>
  );
}

function CourseCard(props: {
  course: TeacherCourseSummary;
  begin: (course: TeacherCourseSummary, action: CourseAction) => void;
  feedback: { tone: "info" | "danger"; text: string } | undefined;
}) {
  const primary = () => primaryAction(props.course);
  const support = `${props.course.name} (${props.course.code}) · Canvas courseId ${props.course.courseId}`;
  return (
    <article class="course-card" id={`course-${props.course.courseId}`}>
      <header class="course-card__header">
        <div>
          <h3>{props.course.name}</h3>
          <p>
            {props.course.code} · Canvas #{props.course.courseId}
          </p>
        </div>
        <Show when={!props.course.canvasVisible}>
          <StatusBadge status={{ label: "Canvas 中不可见", tone: "warning", icon: EyeOffIcon }} />
        </Show>
      </header>
      <div class="status-grid">
        <StatusCell
          label="我的授权"
          status={authorizationStatus(props.course.authorizationStatus)}
          at={props.course.authorizationUpdatedAt}
        />
        <StatusCell
          label="课程空间"
          status={workspaceStatus(props.course.provisioningStatus, props.course.workspaceAvailable)}
          at={props.course.provisioningUpdatedAt}
        />
        <StatusCell
          label="内容同步"
          status={contentStatus(props.course.contentSyncStatus)}
          at={props.course.contentSyncCompletedAt}
        />
        <StatusCell
          label="成员同步"
          status={rosterStatus(props.course.rosterSyncStatus)}
          at={props.course.rosterSyncCompletedAt}
        />
        <StatusCell
          label="同步控制"
          status={syncControlStatus(props.course)}
          at={props.course.syncPausedAt}
        />
      </div>
      <Show
        when={props.course.workspaceAvailable && props.course.authorizationStatus === "pending"}
      >
        <p class="course-note">
          <Check size={16} />
          课程空间可用；你的管理员权限正在开通。
        </p>
      </Show>
      <Show when={props.course.syncPausedAt} keyed>
        {(pausedAt) => (
          <p class="course-note">
            {props.course.syncPausedBy} 于 {formatTime(pausedAt)} 暂停
            {props.course.syncPauseReason ? `：${props.course.syncPauseReason}` : ""}
          </p>
        )}
      </Show>
      <Show when={props.course.provisioningStatus === "error"}>
        <Alert tone="danger">
          <strong>课程空间创建失败</strong>
          <span>请联系管理员，并提供以下支持信息。</span>
          <Button tone="quiet" onClick={() => void navigator.clipboard.writeText(support)}>
            <Copy size={16} />
            复制支持信息
          </Button>
        </Alert>
      </Show>
      <Show when={props.feedback}>
        <Alert tone={props.feedback?.tone ?? "info"}>{props.feedback?.text}</Alert>
      </Show>
      <footer class="course-actions">
        <Show when={primary()} keyed>
          {(action) => (
            <Button onClick={() => props.begin(props.course, action)}>{actionLabel(action)}</Button>
          )}
        </Show>
        <Show when={props.course.authorizationStatus === "active"}>
          <a class="button button--quiet" href={`/courses/${props.course.courseId}/roster`}>
            查看成员快照
          </a>
        </Show>
        <Show
          when={
            props.course.authorizationStatus === "active" &&
            !["pending", "error"].includes(props.course.provisioningStatus ?? "")
          }
        >
          <Button tone="danger" onClick={() => props.begin(props.course, "revoke")}>
            撤销授权
          </Button>
        </Show>
        <Show
          when={
            !primary() && ["pending", "deleting"].includes(props.course.provisioningStatus ?? "")
          }
        >
          <span class="progress-text">处理中，请稍候…</span>
        </Show>
      </footer>
    </article>
  );
}

function StatusCell(props: { label: string; status: StatusView; at: string | null }) {
  return (
    <div class="status-cell">
      <span>{props.label}</span>
      <StatusBadge status={props.status} />
      <small>{props.at ? formatTime(props.at) : "—"}</small>
    </div>
  );
}

function primaryAction(course: TeacherCourseSummary): CourseAction | null {
  if (!course.canvasVisible) return null;
  if (course.authorizationStatus === null || course.authorizationStatus === "revoked")
    return "authorize";
  if (course.provisioningStatus === "reauthorize")
    return course.freshTemporaryCredential ? "recover" : "reconnect";
  if (course.syncPausedAt && course.provisioningStatus === "active") return "resume";
  if (course.contentSyncStatus === "failed" && course.provisioningStatus === "active")
    return "resync";
  if (course.authorizationStatus === "active" && course.provisioningStatus === "active")
    return "pause";
  return null;
}

function actionLabel(action: CourseAction | undefined): string {
  return {
    authorize: "授权课程",
    reconnect: "重新连接 Canvas",
    pause: "暂停同步",
    resume: "恢复同步",
    recover: "恢复课程",
    resync: "重新同步",
    revoke: "撤销授权",
  }[action ?? "authorize"];
}
function dialogDescription(course: TeacherCourseSummary, action: CourseAction | undefined) {
  if (action !== "authorize") return <p>操作只影响这门课程；其他课程保持不变。</p>;
  return (
    <div class="consent-copy">
      <p>
        <strong>{course.name}</strong>（{course.code}）
      </p>
      <ul>
        <li>你将获得此课程知识空间 Admin 权限。</li>
        <li>你的 Canvas 登录凭证将用于课程内容同步和学生自动拉取。</li>
        <li>
          {" "}
          <small>当前 consent policy version：{CONSENT_POLICY_VERSION}</small>
        </li>
      </ul>
    </div>
  );
}

async function errorMessage(response: Response): Promise<string> {
  const result = (await response.json().catch(() => null)) as { error?: string } | null;
  return result?.error === "CANVAS_AUTH_REQUIRED"
    ? "需要重新连接 Canvas。"
    : "操作失败，请刷新后重试。";
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN");
}
function EyeOffIcon() {
  return <span aria-hidden="true">!</span>;
}
