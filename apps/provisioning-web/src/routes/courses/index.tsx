import { Title } from "@solidjs/meta";
import Ban from "lucide-solid/icons/ban";
import Check from "lucide-solid/icons/check";
import Copy from "lucide-solid/icons/copy";
import RefreshCw from "lucide-solid/icons/refresh-cw";
import type { JSX } from "solid-js";
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js";
import { css } from "styled-system/css";
import {
  authorizationStatus,
  contentStatus,
  rosterStatus,
  StatusBadge,
  type StatusView,
  syncControlStatus,
  workspaceStatus,
} from "@/components/course-status";
import { Alert, Button, ConfirmDialog, LinkButton } from "@/components/ui";
import {
  CONSENT_POLICY_VERSION,
  canRevokeAuthorization,
  courseActionErrorMessageFromResponse,
  type TeacherCourseCenterResponse,
  type TeacherCourseSummary,
} from "@/shared/course-center";
import { isEmbeddedInIframe } from "@/shared/embed";
import { styles } from "@/styles/ui";

type CourseAction =
  | "authorize"
  | "reauthorize"
  | "recover"
  | "reconnect"
  | "pause"
  | "resume"
  | "resync"
  | "revoke";

const EMPTY_CENTER: TeacherCourseCenterResponse = {
  courses: [],
  canvasConnection: "available",
  resumedCourseId: null,
};

export default function TeacherCourses() {
  const [mounted, setMounted] = createSignal(false);
  const [sessionLost, setSessionLost] = createSignal(false);
  const [loadFailed, setLoadFailed] = createSignal(false);
  const [intendedCourseId, setIntendedCourseId] = createSignal<number>();
  const [intendedNotice, setIntendedNotice] = createSignal<string>();
  const [submitting, setSubmitting] = createSignal(false);
  const [pendingCourse, setPendingCourse] = createSignal<TeacherCourseSummary>();
  const [pendingAction, setPendingAction] = createSignal<CourseAction>();
  const [deletionNotice, setDeletionNotice] = createSignal<{ activeStudentCount: number }>();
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
    try {
      const response = await fetch("/api/courses");
      if (response.status === 401) {
        // The portal session is minted by the LTI launch only, so redirecting a
        // top-level 401 into the Canvas OAuth flow would not restore it. Prompt
        // re-entry from Canvas instead (Safari also drops third-party iframe
        // cookies, so this path is the recovery point for framed sessions).
        setSessionLost(true);
        // The lost session is the story, not the load: drop an earlier load
        // alert so the teacher is not also told the portal is down.
        setLoadFailed(false);
        return EMPTY_CENTER;
      }
      // The failure is a state of its own: a rejected resource takes the page
      // down when something reads it, and an empty list would claim the teacher
      // has no courses.
      if (!response.ok) {
        setLoadFailed(true);
        return EMPTY_CENTER;
      }
      const value = (await response.json()) as TeacherCourseCenterResponse;
      setLoadFailed(false);
      setSessionLost(false);
      return value;
    } catch {
      // A transport failure and a body that is not JSON are the same dead end
      // as a non-2xx answer: resolve to the failure state so the retry can
      // render, instead of the resource rejecting under an unguarded reader.
      setLoadFailed(true);
      return EMPTY_CENTER;
    }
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

  const confirmDialog = createMemo(() => {
    const course = pendingCourse();
    if (!course) return null;
    const action = pendingAction();
    const notice = deletionNotice();
    if (notice) {
      return {
        title: `永久删除 ${course.name} 的课程知识空间？`,
        description: deletionDescription(course, notice.activeStudentCount),
        confirmLabel: "确认永久删除",
        dangerous: true,
      };
    }
    const consent = action === "authorize" || action === "reauthorize" ? action : null;
    const label = consent ? CONSENT_LABELS[consent] : actionLabel(action);
    return {
      title: consent ? `${label} ${course.name}` : `${label}？`,
      description: dialogDescription(course, action),
      confirmLabel: `确认${label}`,
      dangerous: action === "revoke",
    };
  });

  createEffect(() => {
    const courseId = intendedCourseId();
    const value = center();
    if (!courseId || !value || pendingCourse()) return;
    const course = value.courses.find((entry) => entry.courseId === courseId);
    if (!course) return;
    setIntendedCourseId(undefined);
    // A course Canvas no longer shows cannot be authorized: the confirmation
    // would be refused after the teacher had already consented, and the return
    // link may be a stale bookmark. Explain the dead end instead of opening a
    // dialog that cannot succeed.
    if (!course.canvasVisible) {
      setIntendedNotice(
        `${course.name}（${course.code}）在 Canvas 中已不可见，门户无法完成这次授权。请确认课程仍在你的 Canvas 账号下，再从课程内重新进入；必要时联系管理员。`,
      );
      return;
    }
    const action = recoveryIntent(course);
    // A reconnect has no confirmation step (it starts OAuth directly), so the
    // card's primary action owns it; do not open a dead dialog.
    if (action === "reconnect") return;
    setPendingCourse(course);
    setPendingAction(action);
  });
  const begin = (course: TeacherCourseSummary, action: CourseAction) => {
    if (action === "reconnect") {
      window.location.assign(canvasAuthStartUrl(course.courseId));
      return;
    }
    setPendingCourse(course);
    setPendingAction(action);
    setDeletionNotice(undefined);
  };
  const closeDialog = () => {
    if (!submitting()) {
      setPendingCourse(undefined);
      setDeletionNotice(undefined);
    }
  };
  const submit = async () => {
    const course = pendingCourse();
    const action = pendingAction();
    if (!course || !action || action === "reconnect") return;
    setSubmitting(true);
    try {
      let response: Response;
      if (action === "authorize" || action === "recover" || action === "reauthorize") {
        response = await fetch("/api/authorize/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            courseIds: [course.courseId],
            policyVersion: CONSENT_POLICY_VERSION,
            // Recovery consumes the fresh temporary credential instead of the
            // stored one. An authorize that returned from OAuth also has a fresh
            // temporary credential; using it avoids the 409 loop when the stored
            // credential is rejected for a non-401 reason.
            recovery:
              action === "recover" || action === "reauthorize" || course.freshTemporaryCredential,
          }),
        });
        if (response.status === 409) {
          // The redirect leaves this page; the finally below releases the
          // dialog's loading state so a bfcache-style return does not show a
          // stuck confirm.
          window.location.assign(canvasAuthStartUrl(course.courseId));
          return;
        }
      } else {
        response = await fetch(`/api/courses/${course.courseId}/manage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            confirmDeletion: deletionNotice() === undefined ? undefined : true,
          }),
        });
        if (response.status === 409 && action === "revoke") {
          const body = (await response.json().catch(() => null)) as {
            error?: string;
            activeStudentCount?: number | null;
          } | null;
          if (body?.error === "DELETION_CONFIRMATION_REQUIRED") {
            setDeletionNotice({ activeStudentCount: body.activeStudentCount ?? 0 });
            return;
          }
        }
      }
      setPendingAction(undefined);
      setPendingCourse(undefined);
      setDeletionNotice(undefined);
      const result = response.ok
        ? ((await response.json().catch(() => null)) as {
            outcome?: string;
            deferred?: boolean;
          } | null)
        : null;
      const message = response.ok
        ? successMessage(action, result?.deferred ? "deferred" : result?.outcome)
        : await courseActionErrorMessageFromResponse(response);
      // A 401 on an action means the portal session is gone, not that the action
      // was refused: show the re-entry prompt the load path shows.
      if (response.status === 401) setSessionLost(true);
      setFeedback((current) => ({
        ...current,
        [course.courseId]: { tone: response.ok ? "info" : "danger", text: message },
      }));
      await refetch();
    } catch {
      // A transport failure never reached an answer, so it cannot say whether
      // the action ran: close the dialog and report exactly what is known. The
      // teacher must not be left in a spinner whose only exit is a reload, and
      // a dangerous request must not be replayed on a guess.
      setPendingAction(undefined);
      setPendingCourse(undefined);
      setDeletionNotice(undefined);
      setFeedback((current) => ({
        ...current,
        [course.courseId]: {
          tone: "danger",
          text: "网络异常，未能确认这项操作的结果。请刷新状态后再试。",
        },
      }));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main class={css(styles.main)}>
      <Title>教师课程中心</Title>
      <header class={css(styles.pageHeader)}>
        <div class={css(styles.shrink)}>
          <h1 class={css(styles.pageTitle)}>教师课程中心</h1>
          <p class={css(styles.pageDescription)}>
            在一个课程上下文中查看授权、课程空间、内容同步、成员同步与同步控制。
          </p>
        </div>
        <Button tone="quiet" onClick={() => void refetch()}>
          <RefreshCw size={17} /> 刷新状态
        </Button>
      </header>
      <Show when={sessionLost()}>
        <Show
          when={isEmbeddedInIframe()}
          fallback={
            <Alert tone="danger">
              <strong>登录已失效</strong>
              <span>
                门户会话不可用。请回到 Canvas
                重新进入课程供给门户；已在当前浏览器登录的教师也可连接一次 Canvas 凭证后继续。
              </span>
              <Show when={loadFailed()}>
                <span>刷新未成功，请先按登录失效提示恢复会话。</span>
              </Show>
              <LinkButton
                href={canvasAuthStartUrl()}
                target="_self"
                tone="primary"
                css={styles.alertAction}
              >
                连接 Canvas 凭证
              </LinkButton>
            </Alert>
          }
        >
          <Alert tone="danger">
            <strong>登录已失效</strong>
            <span>
              请回到 Canvas 刷新页面，重新进入课程供给门户；框架内的会话只能通过重新进入恢复。
            </span>
            <LinkButton
              href={canvasAuthStartUrl()}
              target="_blank"
              rel="noopener noreferrer"
              tone="quiet"
              css={styles.alertAction}
            >
              在新标签页中继续操作
            </LinkButton>
            <small>新标签页登录仅在该标签页生效，不会恢复 Canvas 框架内的会话。</small>
            <Show when={loadFailed()}>
              <span>刷新未成功，请先按登录失效提示恢复会话。</span>
            </Show>
          </Alert>
        </Show>
      </Show>
      <Show when={intendedNotice()}>
        {(notice) => (
          <Alert tone="warning">
            <strong>无法完成这次授权</strong>
            <span>{notice()}</span>
          </Alert>
        )}
      </Show>
      <Show when={loadFailed() && !sessionLost()}>
        <Alert tone="danger">
          <strong>无法加载课程中心</strong>
          <span>
            课程列表没有加载成功，可能是网络或门户服务异常；你的 Canvas 连接与授权状态不受影响。
          </span>
          <Button tone="quiet" css={styles.alertAction} onClick={() => void refetch()}>
            <RefreshCw size={17} /> 重试
          </Button>
        </Alert>
      </Show>
      <Show when={center()?.canvasConnection === "none"}>
        <Alert tone="info">
          <strong>首次连接 Canvas</strong>
          <span>连接后可查看你的 Canvas 课程并逐门授权。</span>
          <LinkButton
            href={canvasAuthStartUrl()}
            target="_self"
            tone="primary"
            css={styles.alertAction}
          >
            连接 Canvas
          </LinkButton>
        </Alert>
      </Show>
      <Show when={center()?.canvasConnection === "expired"}>
        <Alert tone="warning">
          <strong>Canvas 连接失效</strong>
          <span>本地课程仍可查看；未授权课程暂不可见。</span>
          <LinkButton
            href={canvasAuthStartUrl()}
            target="_self"
            tone="primary"
            css={styles.alertAction}
          >
            重新连接 Canvas
          </LinkButton>
        </Alert>
      </Show>
      <Show when={!loadFailed() && !sessionLost()}>
        <Show when={!center.loading} fallback={<p class={css(styles.muted)}>加载课程中心…</p>}>
          <For each={groups()} fallback={<section class={css(styles.card)}>暂无课程。</section>}>
            {([term, courses]) => (
              <section class={css(styles.term)}>
                <h2 class={css(styles.termTitle)}>{term}</h2>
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
      </Show>
      <Show when={confirmDialog()} keyed>
        {(dialog) => (
          <ConfirmDialog
            open
            title={dialog.title}
            description={dialog.description}
            confirmLabel={dialog.confirmLabel}
            dangerous={dialog.dangerous}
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
  return (
    <article class={css(styles.card)} id={`course-${props.course.courseId}`}>
      <header class={css(styles.cardHeader)}>
        <div class={css(styles.shrink)}>
          <h3 class={css(styles.cardTitle)}>{props.course.name}</h3>
          <p class={css(styles.muted)}>
            {props.course.code} · Canvas #{props.course.courseId}
          </p>
        </div>
        <Show when={!props.course.canvasVisible}>
          <StatusBadge status={{ label: "Canvas 中不可见", tone: "warning", icon: EyeOffIcon }} />
        </Show>
      </header>
      <fieldset class={css(styles.statusGrid)} aria-label="课程状态">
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
      </fieldset>
      <Show
        when={props.course.workspaceAvailable && props.course.authorizationStatus === "pending"}
      >
        <p class={css(styles.note)}>
          <Check size={16} />
          课程空间可用；你的管理员权限正在开通。
        </p>
      </Show>
      <Show when={props.course.syncPausedAt} keyed>
        {(pausedAt) => (
          <p class={css(styles.note)}>
            {props.course.syncPausedBy} 于 {formatTime(pausedAt)} 暂停
            {props.course.syncPauseReason ? `：${props.course.syncPauseReason}` : ""}
          </p>
        )}
      </Show>
      <Show when={props.course.provisioningStatus === "error"}>
        <Alert tone="danger">
          <strong>课程空间创建失败</strong>
          <span>请联系管理员，并提供以下支持信息。</span>
          <SupportCopy course={props.course} fault="课程空间创建失败" />
        </Alert>
      </Show>
      <Show when={props.course.provisioningStatus === "delete_error"}>
        <Alert tone="danger">
          <strong>课程空间删除未完成</strong>
          <span>
            删除没有成功完成，也无法确认它会自动继续。请联系管理员处理，并提供以下支持信息。
          </span>
          <SupportCopy course={props.course} fault="课程空间删除未完成" />
        </Alert>
      </Show>
      <Show when={props.course.provisioningStatus === "archived"}>
        <p class={css(styles.note)}>
          <Ban size={16} />
          课程已结课归档，知识空间只读保留；需要恢复请联系管理员。
        </p>
      </Show>
      <Show when={props.feedback}>
        <Alert tone={props.feedback?.tone ?? "info"}>{props.feedback?.text}</Alert>
      </Show>
      <footer class={css(styles.actions, styles.courseActions)}>
        <Show when={primary()} keyed>
          {(action) => (
            <Button
              tone={action === "pause" ? "quiet" : "primary"}
              css={styles.courseAction}
              onClick={() => props.begin(props.course, action)}
            >
              {actionLabel(action)}
            </Button>
          )}
        </Show>
        <Show when={props.course.authorizationStatus === "active"}>
          <LinkButton
            href={`/courses/${props.course.courseId}/roster`}
            tone="quiet"
            css={styles.courseAction}
          >
            查看成员快照
          </LinkButton>
        </Show>
        <Show when={canReauthorize(props.course)}>
          <LinkButton
            href={canvasAuthStartUrl(props.course.courseId)}
            target="_self"
            tone="quiet"
            css={styles.courseAction}
          >
            重新授权
          </LinkButton>
        </Show>
        <Show when={canRevokeAuthorization(props.course)}>
          <Button
            tone="danger"
            css={css.raw(styles.courseAction, styles.dangerSecondary)}
            onClick={() => props.begin(props.course, "revoke")}
          >
            撤销授权
          </Button>
        </Show>
        <Show
          when={
            !primary() && ["pending", "deleting"].includes(props.course.provisioningStatus ?? "")
          }
        >
          <span class={css(styles.muted)}>
            {props.course.provisioningStatus === "deleting"
              ? "删除进行中，点击「刷新状态」查看进度"
              : "等待开通，点击「刷新状态」查看进度"}
          </span>
        </Show>
      </footer>
    </article>
  );
}

/**
 * The support-information copy control. One place owns the label, the copied
 * text and the outcome, so the success, the refusal (an iframe can forbid
 * `clipboard-write`) and the manual fallback cannot drift apart. The text stops
 * at what an admin needs to locate the course and the fault: no credentials,
 * no roster, no internal identifiers.
 */
function SupportCopy(props: { course: TeacherCourseSummary; fault: string }) {
  const [outcome, setOutcome] = createSignal<"idle" | "copied" | "failed">("idle");
  const text = () => {
    const course = props.course;
    const workspace = workspaceStatus(course.provisioningStatus, course.workspaceAvailable);
    const updatedAt = course.provisioningUpdatedAt;
    return [
      `课程：${course.name}（${course.code}）`,
      `Canvas courseId：${course.courseId}`,
      `故障：${props.fault}`,
      `课程空间：${workspace.label}${updatedAt ? `（状态更新于 ${formatTime(updatedAt)}）` : ""}`,
    ].join("\n");
  };
  const copy = async () => {
    try {
      // A missing Clipboard API and a rejected write are the same dead end as
      // an explicit Permissions Policy refusal: the teacher still needs the
      // text, so every failure lands on the manual path.
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(text());
      setOutcome("copied");
    } catch {
      setOutcome("failed");
    }
  };
  return (
    <div class={css(styles.support)}>
      <small class={css(styles.muted)}>包含课程标识和当前状态，供管理员定位</small>
      <Show when={outcome() === "failed"}>
        <span role="status">复制失败，请手动复制以下内容</span>
        {/* Readonly and focused on mount so a keyboard user can copy it with
            the system command without hunting for the field. */}
        <textarea
          class={css(styles.textarea)}
          aria-label="报障信息"
          readonly
          ref={(element) => {
            // The ref runs before the element is in the document, so focus and
            // select have to wait for the microtask that follows the insert.
            queueMicrotask(() => {
              element.focus();
              element.select();
            });
          }}
          value={text()}
        />
      </Show>
      <div class={css(styles.supportAction)}>
        <Show when={outcome() === "copied"}>
          <span role="status">已复制</span>
        </Show>
        <Button tone="quiet" css={styles.alertAction} onClick={() => void copy()}>
          <Copy size={16} /> 复制报障信息
        </Button>
      </div>
    </div>
  );
}

function StatusCell(props: { label: string; status: StatusView; at: string | null }) {
  return (
    <div class={css(styles.statusCell)}>
      <span class={css(styles.statusLabel)}>{props.label}</span>
      <StatusBadge status={props.status} />
      <small class={css(styles.statusTime)}>{props.at ? formatTime(props.at) : "—"}</small>
    </div>
  );
}

/** The extra re-authorize entry point: shown for a live workspace and for a
 * failed provisioning, where a stale or under-scoped credential is a common
 * cause and the confirmation requeues the grant for the daemon. A failed
 * workspace leaves the teacher role pending until membership provisioning
 * succeeds, so the error state is offered without an active role. Courses
 * whose primary action already restarts OAuth, and courses Canvas no longer
 * shows, are excluded. */
function canReauthorize(course: TeacherCourseSummary): boolean {
  if (!course.canvasVisible) return false;
  if (course.provisioningStatus === "error")
    return course.authorizationStatus === "active" || course.authorizationStatus === "pending";
  if (course.authorizationStatus !== "active") return false;
  return course.provisioningStatus === null || course.provisioningStatus === "active";
}

/**
 * The confirmation action to pre-select after an OAuth round trip. An active
 * course refreshes its credential, a failed or purged course is retried
 * through the same recovery path, and a reauthorizing course restores with
 * the fresh temporary credential when one exists (otherwise it reconnects).
 */
function recoveryIntent(course: TeacherCourseSummary): CourseAction {
  if (course.provisioningStatus === "reauthorize") return reauthorizeAction(course);
  if (course.provisioningStatus === "purged") return "reauthorize";
  if (course.authorizationStatus === "active" || course.provisioningStatus === "error")
    return "reauthorize";
  return "authorize";
}

/** A reauthorizing course restores with a fresh temporary credential, or reconnects. */
function reauthorizeAction(course: TeacherCourseSummary): CourseAction {
  return course.freshTemporaryCredential ? "recover" : "reconnect";
}

function primaryAction(course: TeacherCourseSummary): CourseAction | null {
  if (!course.canvasVisible) return null;
  // A purged workspace must be rebuilt; any course teacher may trigger it and
  // becomes the new Active Sync Teacher. The rebuilt workspace has no content,
  // so the consent copy reminds the teacher the content syncs again.
  if (course.provisioningStatus === "purged") return "reauthorize";
  if (course.authorizationStatus === null || course.authorizationStatus === "revoked")
    return "authorize";
  if (course.provisioningStatus === "reauthorize") return reauthorizeAction(course);
  // The server refuses resume/resync/pause unless the actor holds an active
  // teacher authorization, so a pending or revoking row must not be offered
  // an action that can only answer 403.
  if (course.authorizationStatus !== "active") return null;
  if (course.syncPausedAt && course.provisioningStatus === "active") return "resume";
  if (course.contentSyncStatus === "failed" && course.provisioningStatus === "active")
    return "resync";
  if (course.provisioningStatus === "active") return "pause";
  return null;
}

const CONSENT_LABELS: Record<"authorize" | "reauthorize", string> = {
  authorize: "授权",
  reauthorize: "重新授权",
};

const ACTION_LABELS: Record<CourseAction, string> = {
  authorize: `${CONSENT_LABELS.authorize}课程`,
  reauthorize: CONSENT_LABELS.reauthorize,
  reconnect: "重新连接 Canvas",
  pause: "暂停同步",
  resume: "恢复同步",
  recover: "恢复课程",
  resync: "重新同步",
  revoke: "撤销授权",
};

function actionLabel(action: CourseAction | undefined): string {
  return ACTION_LABELS[action ?? "authorize"];
}

function canvasAuthStartUrl(courseId?: number): string {
  const query = courseId === undefined ? "" : `?courseId=${courseId}`;
  return `/api/auth/canvas/start${query}`;
}

function successMessage(action: CourseAction, outcome: string | undefined): string {
  // Nothing was applied: a deletion owns the grant until it lands, and this
  // stage queues no intent, so the teacher has to confirm again afterwards.
  if (outcome === "deferred")
    return "工作区删除尚未完成，本次重新授权未生效；请在课程可重新授权时再试（卡片显示「删除失败」时需管理员处理）。";
  if (action === "recover") return "课程恢复请求已接受。";
  if (action === "authorize" || action === "reauthorize")
    return `${CONSENT_LABELS[action]}请求已接受。`;
  if (outcome === "deleting") return "撤销已接受；课程知识空间将永久删除。";
  return "操作已接受。";
}

function dialogDescription(course: TeacherCourseSummary, action: CourseAction | undefined) {
  if (action === "authorize")
    return (
      <ConsentCopy course={course} withPolicyVersion>
        <li>你将获得此课程知识空间的管理员权限。</li>
        <li>你的 Canvas 登录凭证将用于课程内容同步和学生自动拉取。</li>
      </ConsentCopy>
    );
  if (action === "reauthorize")
    return (
      <ConsentCopy course={course} withPolicyVersion>
        <li>将替换你的 Canvas 登录凭证；你的所有课程共用这份凭证。</li>
        <li>更换凭证不会删除已有课程空间、成员或索引内容。</li>
        <li>可用授权范围以 Canvas 当前允许的权限为准；更新凭证不会自动恢复已撤销的权限。</li>
        <Show when={course.provisioningStatus === "error"}>
          <li>该课程的课程空间此前创建失败，确认后系统会继续尝试创建。</li>
        </Show>
        <Show when={course.provisioningStatus === "purged"}>
          <li>该课程的知识空间已被清除，确认后将重建，内容需要重新同步。</li>
        </Show>
      </ConsentCopy>
    );
  if (action === "recover")
    return (
      <ConsentCopy course={course} withPolicyVersion>
        <li>将使用新凭证请求恢复这门课程；你的所有课程共用这份凭证。</li>
        <li>恢复与同步需要后台处理，不会立即完成；可用授权范围以 Canvas 当前允许的权限为准。</li>
      </ConsentCopy>
    );
  return (
    <ConsentCopy course={course}>
      <Show when={action === "pause"}>
        <li>
          暂停这门课程新的内容同步与成员同步；不会删除已有内容或访问权限，也不会中断已经开始的同步。
        </li>
      </Show>
      <Show when={action === "resume"}>
        <li>恢复这门课程的同步并登记完整同步请求，由后台处理，不会立即完成。</li>
      </Show>
      <Show when={action === "resync"}>
        <li>请求更新这门课程的内容，由后台处理，不会立即完成；不会手动重跑成员同步。</li>
      </Show>
      <Show when={action === "revoke"}>
        <li>撤销你对这门课程的授权，后台将移除你的课程空间管理员权限。</li>
        <li>若这是最后一份有效授权，还需再次确认永久删除课程知识空间及其内容。</li>
      </Show>
    </ConsentCopy>
  );
}

function ConsentCopy(props: {
  course: TeacherCourseSummary;
  headerSuffix?: string;
  withPolicyVersion?: boolean;
  children: JSX.Element;
}): JSX.Element {
  return (
    <div>
      <p>
        <strong>{props.course.name}</strong>（{props.course.code}）{props.headerSuffix}
      </p>
      <ul class={css(styles.consentList)}>
        {props.children}
        <Show when={props.withPolicyVersion}>
          <li>
            <small>授权条款版本：{CONSENT_POLICY_VERSION}</small>
          </li>
        </Show>
      </ul>
    </div>
  );
}

function deletionDescription(course: TeacherCourseSummary, activeStudentCount: number) {
  return (
    <ConsentCopy course={course} headerSuffix="是这门课最后一份有效授权。">
      <li>撤销后课程知识空间与全部已索引内容将被永久删除，不可恢复。</li>
      <li>{activeStudentCount} 名学生成员将立即失去访问。</li>
      <li>若教师重新授权，需要重新同步全部课程内容。</li>
    </ConsentCopy>
  );
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN");
}
function EyeOffIcon() {
  return <span aria-hidden="true">!</span>;
}
