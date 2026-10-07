import { FoldSection } from "./FoldSection";
import type { ConsoleState } from "./state";

export function Diagnostics(props: { session: ConsoleState }) {
  const job = () => props.session.snapshot()?.job;
  const status = () => {
    const current = job();
    return current
      ? { running: "正在运行", succeeded: "运行结束", failed: "运行失败" }[current.status]
      : "尚未操作";
  };
  return (
    <section class="control-group">
      <div class="row task-heading">
        <h3>最近操作</h3>
        <span
          id="job-status"
          class="badge"
          role="status"
          data-color={
            job()?.status === "failed"
              ? "red"
              : job()?.status === "succeeded"
                ? "green"
                : job()?.status === "running"
                  ? "blue"
                  : "gray"
          }
          data-status={job()?.status ?? "idle"}
          title={job()?.id}
        >
          {status()}
        </span>
      </div>
      <FoldSection
        id="task-log"
        title="查看执行日志"
        open={props.session.taskLogOpen()}
        onOpenChange={props.session.setTaskLogOpen}
      >
        <pre id="output">{job()?.output ?? ""}</pre>
      </FoldSection>
      <p class="hint">运行结束不代表每门课都成功，请到管理员页面检查。完整日志位置见终端输出。</p>
    </section>
  );
}
