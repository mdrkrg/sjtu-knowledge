import { CommandActions, ScenarioActions } from "./Actions";
import { Diagnostics } from "./Diagnostics";
import type { ConsoleState } from "./state";

export function ControlsPanel(props: { session: ConsoleState }) {
  return (
    <aside id="controls" aria-labelledby="panel-title">
      <div class="panel-heading">
        <h2 id="panel-title">操作面板</h2>
        <p>后台任务处理全部课程，需手动运行。</p>
      </div>
      <p
        id="notice"
        class="notice"
        role="status"
        data-ready={props.session.snapshot()?.ready}
        data-error={props.session.hasError()}
      >
        {props.session.notice()}
      </p>
      <section class="control-group">
        <h3>进入 Portal</h3>
        <div class="button-grid">
          <button
            type="button"
            class="button"
            data-role="teacher"
            title="通过模拟 Canvas 登录教师账号"
            disabled={props.session.disabled("login")}
            onClick={() => {
              void props.session.send({ type: "login", role: "teacher" });
            }}
          >
            以教师身份进入
          </button>
          <button
            type="button"
            class="button"
            data-role="admin"
            title="通过模拟 Canvas 登录管理员账号"
            disabled={props.session.disabled("login")}
            onClick={() => {
              void props.session.send({ type: "login", role: "admin" });
            }}
          >
            以管理员身份进入
          </button>
        </div>
        <p class="hint">首次使用：在 Portal 连接 Canvas，再授权课程。</p>
      </section>
      <CommandActions session={props.session} />
      <ScenarioActions session={props.session} />
      <Diagnostics session={props.session} />
    </aside>
  );
}
