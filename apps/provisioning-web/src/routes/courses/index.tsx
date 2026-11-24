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
import { StatusBadge, workspaceStatus } from "@/components/course-status";
import { CourseStatusGrid } from "@/components/course-status-grid";
import { RichMessage } from "@/components/rich-message";
import { Alert, Button, ConfirmDialog, LinkButton, RouterLinkButton } from "@/components/ui";
import { GuideHost } from "@/features/guide/GuideHost";
import { guideStyles as gs } from "@/features/guide/styles";
import { formatTime } from "@/lib/format-time";
import { apiUrl, canvasAuthStartUrl } from "@/lib/http";
import {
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
    const response = await fetch(apiUrl("courses"));
    if (response.status === 401) {
      // The portal session is minted by the LTI launch only, so redirecting a
      // top-level 401 into the Canvas OAuth flow would not restore it. Prompt
      // re-entry from Canvas instead (Safari also drops third-party iframe
      // cookies, so this path is the recovery point for framed sessions).
      setSessionLost(true);
      // Resolving also clears any earlier resource error: session recovery is
      // the story, not a failed load or an empty course list.
      return EMPTY_CENTER;
    }
    // The alert below owns the copy; this message only marks the failure.
    if (!response.ok) throw new Error("course-center-load-failed");
    const value = (await response.json()) as TeacherCourseCenterResponse;
    setSessionLost(false);
    return value;
  });
  const canvasUnavailable = () =>
    !center.error && center.latest?.canvasConnection === "unavailable";
  const groups = createMemo(() => {
    // Memos recompute even when the list's Show is hidden.
    if (center.error) return [];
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
    if (center.error) return;
    const courseId = intendedCourseId();
    const value = center();
    if (!courseId || !value || value.canvasConnection === "unavailable" || pendingCourse()) return;
    const course = value.courses.find((entry) => entry.courseId === courseId);
    if (!course) return;
    setIntendedCourseId(undefined);
    // A course Canvas no longer shows cannot be authorized: the confirmation
    // would be refused after the teacher had already consented, and the return
    // link may be a stale bookmark. Explain the dead end instead of opening a
    // dialog that cannot succeed.
    if (!course.canvasVisible) {
      setIntendedNotice(
        `${course.name}（${course.code}）已不在你的 Canvas 课程列表中，无法授权。请确认课程仍在 Canvas 中，再从课程内重新进入，或联系管理员。`,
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
        response = await fetch(apiUrl("authorize/confirm"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            courseIds: [course.courseId],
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
        response = await fetch(apiUrl(`courses/${course.courseId}/manage`), {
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
          text: "网络异常，未能确认这项操作的结果。请<control>刷新状态</control>后再试。",
        },
      }));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main class={css(styles.main)}>
      <Title>课程知识库管理</Title>
      <header class={css(styles.pageHeader)}>
        <div class={css(styles.shrink)}>
          <div class={css(gs.heading)}>
            <h1 class={css(styles.pageTitle, { marginBottom: 0 })}>课程知识库管理</h1>
            <GuideHost
              context={{ kind: "statuses" }}
              disabled={!mounted() || center.loading || !!pendingCourse()}
            />
          </div>
          <p class={css(styles.pageDescription)}>
            授权课程并管理它们的知识库空间、内容与成员同步。
          </p>
        </div>
        <div class={css(styles.actions, { marginTop: 0 })}>
          <Button tone="quiet" onClick={() => void refetch()}>
            <RefreshCw size={17} /> 刷新状态
          </Button>
        </div>
      </header>
      <Show when={sessionLost()}>
        <Show
          when={isEmbeddedInIframe()}
          fallback={
            <Alert tone="danger">
              <strong>登录已失效</strong>
              <span>请回到 Canvas 重新进入课程知识库管理中心，或连接一次 Canvas 凭证后继续。</span>
              <Show when={center.error}>
                <span>刷新仍然失败。</span>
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
            <span>请回到 Canvas 刷新页面后重新进入课程知识库管理中心。</span>
            <LinkButton
              href={canvasAuthStartUrl()}
              target="_blank"
              rel="noopener noreferrer"
              tone="quiet"
              css={styles.alertAction}
            >
              在新标签页中继续操作
            </LinkButton>
            <small>仅在这个新标签页生效。</small>
            <Show when={center.error}>
              <span>刷新仍然失败。</span>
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
      <Show when={center.error && !sessionLost()}>
        <Alert tone="danger">
          <strong>无法加载课程列表</strong>
          <span>课程列表暂时加载失败。你的授权与课程空间不受影响。</span>
          <Button tone="quiet" css={styles.alertAction} onClick={() => void refetch()}>
            <RefreshCw size={17} /> 重试
          </Button>
        </Alert>
      </Show>
      {/* Solid's latest accessor also throws on error; guard both connection hints. */}
      <Show when={!center.error && center.latest?.canvasConnection === "none"}>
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
          <GuideHost
            context={{ kind: "connection", status: "none" }}
            disabled={!mounted() || center.loading || !!pendingCourse()}
          />
        </Alert>
      </Show>
      <Show when={!center.error && center.latest?.canvasConnection === "expired"}>
        <Alert tone="warning">
          <strong>Canvas 连接失效</strong>
          <span>已有课程记录仍可查看。未授权课程暂不可见。</span>
          <LinkButton
            href={canvasAuthStartUrl()}
            target="_self"
            tone="primary"
            css={styles.alertAction}
          >
            重新连接 Canvas
          </LinkButton>
          <GuideHost
            context={{ kind: "connection", status: "expired" }}
            disabled={!mounted() || center.loading || !!pendingCourse()}
          />
        </Alert>
      </Show>
      <Show when={canvasUnavailable()}>
        <Alert tone="warning">
          <strong>暂时无法读取 Canvas</strong>
          <span>已有课程记录仍可查看。请重试加载 Canvas 课程，不需要重新连接。</span>
          <Button
            tone="quiet"
            css={styles.alertAction}
            disabled={center.loading}
            onClick={() => void refetch()}
          >
            <RefreshCw size={17} /> 重试
          </Button>
        </Alert>
      </Show>
      <Show when={!center.error && !sessionLost()}>
        <Show when={!center.loading} fallback={<p class={css(styles.muted)}>加载课程列表…</p>}>
          <For
            each={groups()}
            fallback={
              <Show when={!canvasUnavailable()}>
                <section class={css(styles.card)}>暂无课程。</section>
              </Show>
            }
          >
            {([term, courses]) => (
              <section class={css(styles.term)}>
                <h2 class={css(styles.termTitle)}>{term}</h2>
                <For each={courses}>
                  {(course) => (
                    <CourseCard
                      course={course}
                      canvasUnavailable={canvasUnavailable()}
                      begin={begin}
                      feedback={feedback()[course.courseId]}
                      helpDisabled={!mounted() || center.loading || !!pendingCourse()}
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
  canvasUnavailable: boolean;
  begin: (course: TeacherCourseSummary, action: CourseAction) => void;
  feedback: { tone: "info" | "danger"; text: string } | undefined;
  helpDisabled: boolean;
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
        <Show when={!props.course.canvasVisible && !props.canvasUnavailable}>
          <StatusBadge status={{ label: "Canvas 中不可见", tone: "warning", icon: EyeOffIcon }} />
        </Show>
      </header>
      <CourseStatusGrid course={props.course} />
      <Show
        when={props.course.workspaceAvailable && props.course.authorizationStatus === "pending"}
      >
        <p class={css(styles.note)}>
          <Check size={16} />
          课程空间可用，你的管理员权限正在开通。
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
          课程已结课归档，知识空间只读保留。需要恢复请联系管理员。
        </p>
      </Show>
      <Show when={props.feedback}>
        <Alert tone={props.feedback?.tone ?? "info"}>
          <RichMessage message={props.feedback?.text ?? ""} />
        </Alert>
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
          <RouterLinkButton
            href={`/courses/${props.course.courseId}/roster`}
            tone="quiet"
            css={styles.courseAction}
          >
            查看成员快照
          </RouterLinkButton>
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
            <RichMessage
              message={
                props.course.provisioningStatus === "deleting"
                  ? "删除进行中，点击<control>刷新状态</control>查看进度"
                  : "等待开通，点击<control>刷新状态</control>查看进度"
              }
            />
          </span>
        </Show>
        <Show when={!props.canvasUnavailable}>
          <GuideHost
            context={{ kind: "course", course: props.course }}
            disabled={props.helpDisabled}
          />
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
      `Canvas 课程 ID：${course.courseId}`,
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
      <small class={css(styles.muted)}>供管理员定位问题</small>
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

function successMessage(action: CourseAction, outcome: string | undefined): string {
  // Nothing was applied: a deletion owns the grant until it lands, and this
  // stage queues no intent, so the teacher has to confirm again afterwards.
  if (outcome === "deferred")
    return "课程空间仍在删除，本次重新授权没有生效。删除完成后再试。若卡片显示<status>删除失败</status>，请联系管理员。";
  if (action === "recover") return "课程恢复请求已接受。";
  if (action === "authorize" || action === "reauthorize")
    return `${CONSENT_LABELS[action]}请求已接受。`;
  if (outcome === "deleting") return "撤销已接受，课程知识空间将永久删除。";
  return "操作已提交，稍后可在卡片查看结果。";
}

function dialogDescription(course: TeacherCourseSummary, action: CourseAction | undefined) {
  if (action === "authorize")
    return (
      <ConsentCopy course={course}>
        <li>你将获得此课程知识空间的管理员权限。</li>
        <li>你的 Canvas 登录凭证将用于同步课程资料和学生名单。</li>
      </ConsentCopy>
    );
  if (action === "reauthorize")
    return (
      <ConsentCopy course={course}>
        <li>将替换你的 Canvas 登录凭证。所有课程共用这份凭证。</li>
        <li>能同步的范围以 Canvas 当前权限为准。更新凭证不会自动恢复在 Canvas 已取消的权限。</li>
        <li>已有课程空间、成员和资料不受影响。</li>
        <Show when={course.provisioningStatus === "error"}>
          <li>该课程的课程空间此前创建失败，确认后系统会继续尝试创建。</li>
        </Show>
        <Show when={course.provisioningStatus === "purged"}>
          <li>该课程的知识空间已被清除，确认后将重建并重新同步内容。</li>
        </Show>
      </ConsentCopy>
    );
  if (action === "recover")
    return (
      <ConsentCopy course={course}>
        <li>将使用新凭证恢复这门课程。所有课程共用这份凭证。</li>
        <li>恢复在后台进行，完成后可在卡片查看进度。</li>
      </ConsentCopy>
    );
  return (
    <ConsentCopy course={course}>
      <Show when={action === "pause"}>
        <li>暂停这门课程新的内容与成员同步。已有内容和访问权限保留，已开始的同步可能继续完成。</li>
      </Show>
      <Show when={action === "resume"}>
        <li>恢复同步，并登记完整同步请求。由后台处理，不会立即完成。</li>
      </Show>
      <Show when={action === "resync"}>
        <li>请求更新这门课程的资料。由后台处理，不会立即完成，也不会重跑成员同步。</li>
      </Show>
      <Show when={action === "revoke"}>
        <li>撤销你对这门课程的授权。后台会移除你的课程空间管理员权限。</li>
        <li>若这是最后一份有效授权，还需确认永久删除课程知识空间及其内容。</li>
      </Show>
    </ConsentCopy>
  );
}

function ConsentCopy(props: {
  course: TeacherCourseSummary;
  headerSuffix?: string;
  children: JSX.Element;
}): JSX.Element {
  return (
    <div>
      <p>
        <strong>{props.course.name}</strong>（{props.course.code}）{props.headerSuffix}
      </p>
      <ul class={css(styles.consentList)}>{props.children}</ul>
    </div>
  );
}

function deletionDescription(course: TeacherCourseSummary, activeStudentCount: number) {
  return (
    <ConsentCopy course={course} headerSuffix="是这门课最后一份有效授权。">
      <li>撤销后课程知识空间与全部已索引内容将被永久删除，不可恢复。</li>
      <li>删除完成后，{activeStudentCount} 名学生成员将无法再访问空间。</li>
      <li>重新授权后需要重新同步全部课程内容。</li>
    </ConsentCopy>
  );
}

function EyeOffIcon() {
  return <span aria-hidden="true">!</span>;
}
