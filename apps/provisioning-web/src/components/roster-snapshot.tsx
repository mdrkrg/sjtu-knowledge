import { createMemo, createResource, createSignal, For, onMount, Show } from "solid-js";
import { css } from "styled-system/css";
import type { RosterSnapshotResponse } from "@/shared/roster";
import { styles } from "@/styles/ui";
import { Alert, Button } from "./ui";

interface RosterSnapshotViewProps {
  endpoint: string;
  title: string;
  backHref: string;
}

export function RosterSnapshotView(props: RosterSnapshotViewProps) {
  const [mounted, setMounted] = createSignal(false);
  const [status, setStatus] = createSignal<"active" | "left">("active");
  const [searchInput, setSearchInput] = createSignal("");
  const [search, setSearch] = createSignal("");
  const [page, setPage] = createSignal(1);
  onMount(() => setMounted(true));

  const query = createMemo(() =>
    mounted()
      ? {
          status: status(),
          search: search(),
          page: page(),
        }
      : null,
  );
  const [snapshot] = createResource(query, async (request) => {
    if (!request) return undefined;
    const params = new URLSearchParams({
      status: request.status,
      page: String(request.page),
    });
    if (request.search) params.set("search", request.search);
    const response = await fetch(`${props.endpoint}?${params}`);
    if (!response.ok) throw new Error("无法加载成员快照，请稍后重试。");
    return (await response.json()) as RosterSnapshotResponse;
  });
  const switchStatus = (nextStatus: "active" | "left") => {
    setStatus(nextStatus);
    setPage(1);
  };
  const submitSearch = (event: SubmitEvent) => {
    event.preventDefault();
    setSearch(searchInput().trim());
    setPage(1);
  };
  const pageCount = () => {
    const value = snapshot();
    return value ? Math.max(1, Math.ceil(value.total / value.pageSize)) : 1;
  };

  return (
    <main class={css(styles.main)}>
      <header class={css(styles.pageHeader)}>
        <div class={css(styles.shrink)}>
          <h1 class={css(styles.pageTitle)}>{props.title}</h1>
          <p class={css(styles.pageDescription)}>
            成员信息来自最近一次课程成员同步，并非 Canvas 实时名单。
          </p>
        </div>
        <a href={props.backHref}>返回课程</a>
      </header>

      <Show when={snapshot.error}>
        <Alert tone="danger">{snapshot.error.message}</Alert>
      </Show>
      <Show when={!snapshot.error}>
        <Show when={snapshot()} fallback={<p class={css(styles.muted)}>加载成员快照…</p>}>
          {(value) => (
            <>
              <section class={css(styles.rosterSummary)} aria-label="成员快照摘要">
                <div class={css(styles.rosterStat)}>
                  <span class={css(styles.rosterLabel)}>在读成员</span>
                  <strong class={css(styles.rosterCount)}>{value().activeCount}</strong>
                </div>
                <div class={css(styles.rosterStat)}>
                  <span class={css(styles.rosterLabel)}>已离课成员</span>
                  <strong class={css(styles.rosterCount)}>{value().leftCount}</strong>
                </div>
                <div class={css(styles.rosterStat, styles.rosterSyncStat)}>
                  <span class={css(styles.rosterLabel)}>最近成功同步</span>
                  <Show when={value().lastSuccessfulSyncAt} fallback="尚无成功快照">
                    {(timestamp) => formatTime(timestamp())}
                  </Show>
                </div>
              </section>

              <Show
                when={
                  value().latestSyncStatus === "partial" || value().latestSyncStatus === "failed"
                }
              >
                <Alert tone={value().latestSyncStatus === "partial" ? "warning" : "danger"}>
                  <strong>
                    {value().latestSyncStatus === "partial" ? "部分成员未同步" : "最近同步失败"}
                  </strong>
                  <span>当前快照可能不完整或不是最新名单；持续异常请联系管理员。</span>
                  <Show when={value().latestError}>{(error) => <span>{error()}</span>}</Show>
                </Alert>
              </Show>

              <section class={css(styles.card)}>
                <div class={css(styles.rosterToolbar)}>
                  <fieldset class={css(styles.rosterTabs)}>
                    <legend class={css(styles.srOnly)}>成员状态</legend>
                    <button
                      type="button"
                      class={css(
                        styles.rosterTab,
                        status() === "active" && styles.rosterTabSelected,
                      )}
                      aria-pressed={status() === "active"}
                      onClick={() => switchStatus("active")}
                    >
                      在读 {value().activeCount}
                    </button>
                    <button
                      type="button"
                      class={css(styles.rosterTab, status() === "left" && styles.rosterTabSelected)}
                      aria-pressed={status() === "left"}
                      onClick={() => switchStatus("left")}
                    >
                      已离课 {value().leftCount}
                    </button>
                  </fieldset>
                  <search>
                    <form onSubmit={submitSearch}>
                      <label
                        class={css(styles.rosterLabel, styles.searchLabel)}
                        for="roster-search"
                      >
                        按 SIS ID 或邮箱搜索
                      </label>
                      <div class={css(styles.searchControls)}>
                        <input
                          class={css(styles.input, styles.searchInput)}
                          id="roster-search"
                          type="search"
                          value={searchInput()}
                          onInput={(event) => setSearchInput(event.currentTarget.value)}
                          placeholder="输入 SIS ID 或邮箱"
                        />
                        <Button type="submit" tone="quiet" css={styles.searchButton}>
                          搜索
                        </Button>
                      </div>
                    </form>
                  </search>
                </div>

                <Show
                  when={value().members.length > 0}
                  fallback={
                    <div class={css(styles.rosterEmpty)}>
                      {emptyMessage(value(), status(), search())}
                      <Show when={value().page > pageCount()}>
                        <Button tone="quiet" onClick={() => setPage(1)}>
                          返回第一页
                        </Button>
                      </Show>
                    </div>
                  }
                >
                  <section class={css(styles.tableScroll)} aria-label="成员快照表格">
                    <table class={css(styles.table)}>
                      <thead>
                        <tr>
                          <th class={css(styles.tableCell)} scope="col">
                            SIS ID
                          </th>
                          <th class={css(styles.tableCell)} scope="col">
                            邮箱
                          </th>
                          <th class={css(styles.tableCell)} scope="col">
                            状态
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={value().members}>
                          {(member) => (
                            <tr>
                              <td class={css(styles.tableCell)}>{member.sisId}</td>
                              <td class={css(styles.tableCell)}>{member.email ?? "—"}</td>
                              <td class={css(styles.tableCell)}>
                                {member.status === "active" ? "在读" : "已离课"}
                              </td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </section>
                </Show>

                <Show when={pageCount() > 1} fallback={<p>共 {value().total} 人</p>}>
                  <nav class={css(styles.nav, styles.pagination)} aria-label="成员分页">
                    <Button
                      type="button"
                      tone="quiet"
                      disabled={value().page <= 1}
                      onClick={() => setPage(value().page - 1)}
                    >
                      上一页
                    </Button>
                    <span class={css(styles.muted)}>
                      第 {value().page} / {pageCount()} 页，共 {value().total} 人
                    </span>
                    <Button
                      type="button"
                      tone="quiet"
                      disabled={value().page >= pageCount()}
                      onClick={() => setPage(value().page + 1)}
                    >
                      下一页
                    </Button>
                  </nav>
                </Show>
              </section>
            </>
          )}
        </Show>
      </Show>
    </main>
  );
}

function emptyMessage(
  value: RosterSnapshotResponse,
  status: "active" | "left",
  search: string,
): string {
  if (value.page > Math.max(1, Math.ceil(value.total / value.pageSize)))
    return "本页没有成员，请返回第一页。";
  const label = status === "active" ? "在读" : "已离课";
  if (search) return `没有符合条件的${label}成员。请尝试调整搜索条件。`;
  if (
    !value.latestSyncStatus &&
    !value.lastSuccessfulSyncAt &&
    value.activeCount + value.leftCount === 0
  )
    return "尚无成员同步记录，请返回课程查看同步状态。";
  return `当前快照没有${label}成员。`;
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
