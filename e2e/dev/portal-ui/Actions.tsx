import { For } from "solid-js";
import type { PortalCommand } from "../portal-protocol";
import { FoldSection } from "./FoldSection";
import type { ConsoleState } from "./state";

const COMMAND_ACTIONS: Array<{ command: PortalCommand; label: string; title: string }> = [
  {
    command: "poll-once",
    label: "处理课程申请与同步设置",
    title:
      "poll-once：先处理暂停、恢复等同步设置，再开通已授权的课程；不更新学生名单，也不重试失败记录",
  },
  {
    command: "provision-pending",
    label: "开通已授权的课程",
    title: "provision-pending：为已授权、尚未开通的课程创建知识空间",
  },
  {
    command: "roster-sweep",
    label: "更新课程学生名单",
    title: "roster-sweep：按 Canvas 名单添加学生，并移除已退课的学生",
  },
  {
    command: "dlq-replay",
    label: "重试失败的后台任务",
    title: "dlq-replay：重试已到重试时间的失败记录；首次失败至少等待 1 秒",
  },
];

export function CommandActions(props: { session: ConsoleState }) {
  return (
    <section class="control-group">
      <h3>运行后台任务</h3>
      <div class="command-list">
        <For each={COMMAND_ACTIONS}>
          {(item) => (
            <button
              type="button"
              class={`button ${item.command === "poll-once" ? "button-primary" : ""}`}
              data-command={item.command}
              title={item.title}
              disabled={props.session.disabled("command")}
              onClick={() => props.session.runCommand(item.command)}
            >
              <span>{item.label}</span>
              <code class="command-name">{item.command}</code>
            </button>
          )}
        </For>
      </div>
    </section>
  );
}

export function ScenarioActions(props: { session: ConsoleState }) {
  return (
    <section class="control-group">
      <FoldSection
        id="world-settings"
        title="重置测试数据"
        open={props.session.worldOpen()}
        onOpenChange={props.session.setWorldOpen}
      >
        <div class="button-grid">
          <button
            type="button"
            class="button button-danger"
            data-reset="interactive"
            disabled={props.session.disabled("reset")}
            onClick={() => props.session.reset("interactive")}
          >
            开始操作测试
          </button>
          <button
            type="button"
            class="button button-danger"
            data-reset="gallery"
            disabled={props.session.disabled("reset")}
            onClick={() => props.session.reset("gallery")}
          >
            加载状态示例
          </button>
        </div>
        <p>
          两种方式都会清空当前测试记录，需要重新登录。操作测试可授权课程、运行后台任务；状态示例展示
          17 种课程状态，只供查看，不运行任务或模拟退课、失败。
        </p>
      </FoldSection>
      <FoldSection
        class="advanced"
        id="scenario-settings"
        title="模拟失败与退课"
        open={props.session.scenarioOpen()}
        onOpenChange={props.session.setScenarioOpen}
      >
        <button
          type="button"
          id="fail-next"
          class="button full-width"
          title="只模拟一次创建课程空间失败；若课程已有空间，则不会触发"
          disabled={props.session.disabled("fail-next-provision")}
          onClick={() => {
            void props.session.send({ type: "fail-next-provision" });
          }}
        >
          让下次课程开通失败
        </button>
        <label class="field">
          选择要退课的课程
          <select
            id="courses"
            onChange={(event) => props.session.setCourseId(Number(event.currentTarget.value))}
          >
            <For each={props.session.courses()}>
              {(course) => (
                <option value={course.id} selected={course.id === props.session.courseId()}>
                  {course.name}
                </option>
              )}
            </For>
          </select>
        </label>
        <button
          type="button"
          id="drop-student"
          class="button full-width"
          title="从所选课程的 Canvas 名单中移除测试学生，再运行“更新课程学生名单”查看结果"
          disabled={props.session.disabled("drop-student") || !props.session.courseId()}
          onClick={() => {
            const courseId = props.session.courseId();
            if (courseId) void props.session.send({ type: "drop-student", courseId });
          }}
        >
          模拟测试学生退课
        </button>
      </FoldSection>
    </section>
  );
}
