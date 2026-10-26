import { type GuideRect, rectVariables } from "@sjtu-knowledge/frontend-utils/guide";
import { createMemo, Show } from "solid-js";
import { css } from "styled-system/css";
import { CourseStatusGrid } from "@/components/course-status-grid";
import { RosterMemberTable } from "@/components/roster-member-table";
import { Alert, Badge, Button } from "@/components/ui";
import type { TeacherCourseSummary } from "@/shared/course-center";
import { styles } from "@/styles/ui";
import type { GuidePlayer } from "./createGuidePlayer";
import { guideCourse, guideMembers, guidePageSize, guideTimestamp } from "./fixtures";
import { type GuideTarget, guideDialogCopy } from "./steps";
import { guideStyles as gs } from "./styles";

export function GuideScene(props: {
  player: GuidePlayer;
  bounds: GuideRect;
  sceneRef(element: HTMLElement): void;
  register(target: GuideTarget, element: HTMLElement): void;
}) {
  const frame = () => props.player.frame;
  const course = createMemo<TeacherCourseSummary>(() => ({
    ...guideCourse,
    authorizationStatus: frame().authorization,
    authorizationUpdatedAt: frame().authorization ? guideTimestamp : null,
    provisioningStatus: frame().workspace,
    provisioningUpdatedAt: frame().workspace ? guideTimestamp : null,
    workspaceAvailable: frame().workspaceAvailable,
    contentSyncStatus: frame().content,
    contentSyncCompletedAt: frame().content === "success" ? guideTimestamp : null,
    rosterSyncStatus: frame().roster,
    rosterSyncCompletedAt: frame().roster === "success" ? guideTimestamp : null,
    syncPausedAt: frame().paused ? guideTimestamp : null,
  }));
  const filtered = createMemo(() =>
    guideMembers.filter(
      (member) =>
        member.status === frame().memberStatus &&
        `${member.sisId} ${member.email}`.toLowerCase().includes(frame().search.toLowerCase()),
    ),
  );
  const members = createMemo(() =>
    filtered().slice((frame().page - 1) * guidePageSize, frame().page * guidePageSize),
  );
  const action = (target: GuideTarget, label: string, dangerous = false) => (
    <Button
      type="button"
      tone={dangerous ? "danger" : "quiet"}
      css={css.raw(styles.courseAction, frame().target === target && frame().pressed && gs.pressed)}
      ref={(el) => props.register(target, el)}
    >
      {label}
    </Button>
  );
  return (
    <section
      ref={props.sceneRef}
      class={css(gs.scene)}
      style={rectVariables(props.bounds)}
      inert
      aria-hidden="true"
      aria-label="示例课程场景"
    >
      <Show
        when={frame().pane === "course"}
        fallback={
          <>
            <header class={css(styles.cardHeader)}>
              <h2 class={css(styles.sectionTitle)}>数据结构入门 · 成员</h2>
              <Badge tone="info">只读</Badge>
            </header>
            <p class={css(styles.muted)}>
              本课程的成员信息来自最近一次同步，不是 Canvas 实时名单。
            </p>
            <div class={css(styles.card)}>
              <div class={css(styles.rosterToolbar)}>
                <fieldset class={css(styles.rosterTabs)} ref={(el) => props.register("filter", el)}>
                  <legend class={css(styles.srOnly)}>成员状态</legend>
                  <button
                    type="button"
                    class={css(
                      styles.rosterTab,
                      frame().memberStatus === "active" && styles.rosterTabSelected,
                    )}
                    aria-pressed={frame().memberStatus === "active"}
                  >
                    在读 4
                  </button>
                  <button
                    type="button"
                    class={css(
                      styles.rosterTab,
                      frame().memberStatus === "left" && styles.rosterTabSelected,
                    )}
                    aria-pressed={frame().memberStatus === "left"}
                  >
                    已离课 1
                  </button>
                </fieldset>
                <div ref={(el) => props.register("search", el)}>
                  <label
                    class={css(styles.rosterLabel, styles.searchLabel)}
                    for="guide-roster-search"
                  >
                    按 SIS ID 或邮箱搜索
                  </label>
                  <div class={css(styles.searchControls)}>
                    <input
                      id="guide-roster-search"
                      class={css(styles.input, styles.searchInput)}
                      type="search"
                      readonly
                      value={frame().searchInput}
                    />
                    <Button type="button" tone="quiet">
                      搜索
                    </Button>
                  </div>
                </div>
              </div>
              <div ref={(el) => props.register("members", el)}>
                <RosterMemberTable members={members()} />
              </div>
              <Show
                when={filtered().length > guidePageSize}
                fallback={<p>共 {filtered().length} 人</p>}
              >
                <nav class={css(styles.nav, styles.pagination)} aria-label="成员分页">
                  <Button type="button" tone="quiet" disabled={frame().page === 1}>
                    上一页
                  </Button>
                  <span>
                    第 {frame().page} / {Math.ceil(filtered().length / guidePageSize)} 页，共{" "}
                    {filtered().length} 人
                  </span>
                  <Button
                    type="button"
                    tone="quiet"
                    disabled={frame().page >= Math.ceil(filtered().length / guidePageSize)}
                    ref={(el) => props.register("next-page", el)}
                  >
                    下一页
                  </Button>
                </nav>
              </Show>
            </div>
          </>
        }
      >
        <Show
          when={props.player.step() !== "connect" || frame().connected}
          fallback={
            <Alert tone="info">
              <strong>首次连接 Canvas</strong>
              <span>连接后可查看课程，仍需逐门确认授权。</span>
              {action("reconnect", "连接 Canvas")}
            </Alert>
          }
        >
          <article class={css(styles.card)}>
            <header class={css(styles.cardHeader)}>
              <div class={css(styles.shrink)}>
                <h2 class={css(styles.cardTitle)}>{guideCourse.name}</h2>
                <p class={css(styles.muted)}>
                  示例课程 · {frame().teachers === 2 ? "林老师、周老师" : "林老师"}
                </p>
              </div>
            </header>
            <Show when={frame().workspace === "reauthorize"}>
              <Alert tone="warning">
                <span>
                  {frame().connected
                    ? "Canvas 连接已更新，请确认恢复课程。"
                    : "Canvas 连接失效，原空间与内容保留。"}
                </span>
                <Show when={!frame().connected}>{action("reconnect", "重新连接 Canvas")}</Show>
              </Alert>
            </Show>
            <div ref={(el) => props.register("status", el)}>
              <CourseStatusGrid course={course()} />
            </div>
            <Show when={frame().authorization === "revoked"}>
              <p class={css(styles.note)}>
                {frame().workspace === "purged"
                  ? "空间与内容已删除，本课程学生失去空间访问。其他课程不受影响。"
                  : "你的管理授权已停止。周老师继续管理与同步，课程内容和学生访问保留。"}
              </p>
            </Show>
            <footer class={css(styles.actions, styles.courseActions)}>
              <Show when={props.player.step() === "authorize"}>{action("authorize", "授权")}</Show>
              <Show when={props.player.step() === "connection" && frame().connected}>
                {action("recover", "恢复课程")}
              </Show>
              <Show when={props.player.step() === "pause"}>{action("pause", "暂停同步")}</Show>
              <Show when={props.player.step() === "resume"}>{action("resume", "恢复同步")}</Show>
              <Show when={props.player.step() === "resync"}>{action("resync", "重新同步")}</Show>
              <Show when={props.player.step() === "roster"}>
                {action("roster", "查看成员快照")}
              </Show>
              <Show
                when={
                  props.player.step() === "revokeRemaining" || props.player.step() === "revokeLast"
                }
              >
                {action("revoke", "撤销授权", true)}
              </Show>
            </footer>
          </article>
        </Show>
      </Show>
      <Show when={frame().dialog} keyed>
        {(dialog) => (
          <div class={css(gs.demoDialogPositioner)}>
            <section class={css(styles.dialog, gs.demoDialog)}>
              <h2 class={css(styles.dialogTitle)}>{guideDialogCopy[dialog].title}</h2>
              <p>{guideDialogCopy[dialog].description}</p>
              <div class={css(styles.actions)}>
                <Button type="button" tone="quiet">
                  取消
                </Button>
                <Button
                  type="button"
                  tone={dialog === "delete" || dialog === "revoke" ? "danger" : "primary"}
                  css={frame().pressed ? gs.pressed : undefined}
                  ref={(el) => props.register("confirm", el)}
                >
                  {dialog === "delete" ? "确认永久删除" : "确认"}
                </Button>
              </div>
            </section>
          </div>
        )}
      </Show>
    </section>
  );
}
