import {
  batch,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  onCleanup,
  onMount,
  untrack,
} from "solid-js";
import type {
  PortalActionRequest,
  PortalCommand,
  PortalMode,
  PortalSnapshot,
} from "../portal-protocol";

function formatErrorMessage(error: unknown) {
  if (error instanceof TypeError) return "无法连接控制台，请确认开发服务仍在运行。";
  return error instanceof Error ? error.message : String(error);
}

function noticeText(
  state: PortalSnapshot | undefined,
  actionError: string,
  connectionError: string,
): string {
  if (actionError || connectionError) return actionError || connectionError;
  if (!state) return "正在读取测试数据…";
  const job = state.job;
  if (!state.ready) {
    return job?.status === "failed" && job.action.type === "reset"
      ? "重置未完成，请查看执行日志，再重新重置测试数据。"
      : (state.reason ?? "测试数据暂时无法使用，请先重置测试数据。");
  }
  if (job?.status === "succeeded" && job.action.type === "login") {
    return `已以${job.action.role === "teacher" ? "教师" : "管理员"}身份进入 Portal。`;
  }
  if (job?.status === "succeeded" && job.action.type === "reset") {
    return "测试数据已重置，请重新登录。";
  }
  return state.mode === "gallery"
    ? "这里只展示课程状态，不运行后台任务。"
    : "先在 Portal 授权课程，再运行下方的后台任务。";
}

/** Poll control state, submit actions, and apply resulting iframe navigation. */
export function createConsoleState(frame: HTMLIFrameElement, portalOrigin: string) {
  const [posting, setPosting] = createSignal(false);
  const [actionError, setActionError] = createSignal("");
  const [connectionError, setConnectionError] = createSignal("");
  const [courseId, setCourseId] = createSignal<number>();
  const [worldOpen, setWorldOpen] = createSignal(false);
  const [taskLogOpen, setTaskLogOpen] = createSignal(false);
  const [scenarioOpen, setScenarioOpen] = createSignal(false);
  const controller = new AbortController();
  let disposed = false;
  let handledJobId: string | undefined;
  let pollTimer: number | undefined;
  let pendingPoll: Promise<void> | undefined;
  let resetHintShown = false;
  const refreshPortal = () => {
    frame.src = `${portalOrigin}/courses`;
  };
  const [snapshot, { refetch }] = createResource<PortalSnapshot>(async () => {
    const response = await fetch("/api/state", {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) throw new Error("控制台连接已失效，请刷新页面后重试。");
    return response.json() as Promise<PortalSnapshot>;
  });
  const poll = () => {
    if (disposed || snapshot.loading) return pendingPoll ?? Promise.resolve();
    pendingPoll = Promise.resolve(refetch())
      .then(() => undefined)
      .finally(() => {
        pendingPoll = undefined;
      });
    return pendingPoll;
  };
  const tick = async () => {
    await poll();
    if (!disposed) pollTimer = window.setTimeout(tick, 750);
  };
  createEffect(() => {
    const error = snapshot.error;
    if (error !== undefined) {
      setConnectionError(formatErrorMessage(error));
      return;
    }
    const state = snapshot();
    if (!state) return;
    batch(() => {
      setConnectionError("");
      if (!state.courses.some((course) => course.id === untrack(courseId))) {
        setCourseId(state.courses[0]?.id);
      }
      if (!state.ready && !resetHintShown) {
        setWorldOpen(true);
        resetHintShown = true;
      }
      if (state.ready) resetHintShown = false;
    });
    const job = state.job;
    if (!job || job.status === "running" || job.id === handledJobId) return;
    handledJobId = job.id;
    if (job.status === "failed") {
      setTaskLogOpen(true);
      return;
    }
    if (job.action.type === "login" && job.result) frame.src = job.result.url;
    if (job.action.type === "command") refreshPortal();
    if (job.action.type === "reset") {
      frame.src = "about:blank";
      setWorldOpen(false);
    }
  });
  onMount(() => {
    pollTimer = window.setTimeout(tick, 750);
  });
  onCleanup(() => {
    disposed = true;
    window.clearTimeout(pollTimer);
    controller.abort();
  });
  const isBusy = () => posting() || snapshot()?.job?.status === "running";
  const courses = () => snapshot()?.courses ?? [];
  const disabled = (type: PortalActionRequest["type"]) => {
    const state = snapshot();
    return (
      isBusy() ||
      !state ||
      Boolean(connectionError()) ||
      (type !== "reset" && !state.ready) ||
      (state.mode === "gallery" &&
        ["command", "fail-next-provision", "drop-student"].includes(type))
    );
  };
  const send = async (action: PortalActionRequest) => {
    if (disabled(action.type)) return;
    batch(() => {
      setPosting(true);
      setActionError("");
    });
    try {
      const response = await fetch("/api/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
        signal: controller.signal,
      });
      const result: { error?: string } = await response.json();
      if (!response.ok) throw new Error(result.error ?? "操作没能提交，请查看开发服务日志。");
    } catch (error) {
      if (!disposed) setActionError(formatErrorMessage(error));
    } finally {
      // A read started before POST may contain the old job. Wait, then request fresh state.
      await pendingPoll;
      await poll();
      if (!disposed) setPosting(false);
    }
  };
  const hasError = () => Boolean(actionError() || connectionError());
  const notice = createMemo(() => noticeText(snapshot(), actionError(), connectionError()));
  return {
    snapshot,
    courses,
    courseId,
    setCourseId,
    worldOpen,
    setWorldOpen,
    taskLogOpen,
    setTaskLogOpen,
    scenarioOpen,
    setScenarioOpen,
    notice,
    hasError,
    disabled,
    send,
    refreshPortal,
    reset(mode: PortalMode) {
      const name = mode === "gallery" ? "状态示例" : "操作测试数据";
      if (window.confirm(`要清空全部测试记录，并加载${name}吗？此操作无法撤销，你需要重新登录。`))
        void send({ type: "reset", mode, confirm: true });
    },
    runCommand(command: PortalCommand) {
      void send({ type: "command", command });
    },
  };
}

export type ConsoleState = ReturnType<typeof createConsoleState>;
