import { createMemo, createResource, createSignal, For, onMount, Show } from "solid-js";
import type { RosterSnapshotResponse } from "@/shared/roster";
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
    <main>
      <header class="page-header">
        <div>
          <p class="eyebrow">Roster Snapshot</p>
          <h1>{props.title}</h1>
          <p>成员信息来自最近一次课程成员同步，并非 Canvas 实时名单。</p>
        </div>
        <a href={props.backHref}>返回课程</a>
      </header>

      <Show when={snapshot.error}>
        <Alert tone="danger">{snapshot.error.message}</Alert>
      </Show>
      <Show when={!snapshot.error}>
        <Show when={snapshot()} fallback={<p class="loading-state">加载成员快照…</p>}>
          {(value) => (
            <>
              <section class="roster-summary" aria-label="成员快照摘要">
                <div>
                  <span>在读成员</span>
                  <strong>{value().activeCount}</strong>
                </div>
                <div>
                  <span>已离课成员</span>
                  <strong>{value().leftCount}</strong>
                </div>
                <div>
                  <span>最近成功同步</span>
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

              <section class="course-card roster-panel">
                <div class="roster-toolbar">
                  <fieldset class="roster-tabs">
                    <legend class="sr-only">成员状态</legend>
                    <button
                      type="button"
                      class="roster-tab"
                      aria-pressed={status() === "active"}
                      onClick={() => switchStatus("active")}
                    >
                      在读 {value().activeCount}
                    </button>
                    <button
                      type="button"
                      class="roster-tab"
                      aria-pressed={status() === "left"}
                      onClick={() => switchStatus("left")}
                    >
                      已离课 {value().leftCount}
                    </button>
                  </fieldset>
                  <search>
                    <form class="roster-search" onSubmit={submitSearch}>
                      <label for="roster-search">按 SIS ID 或邮箱搜索</label>
                      <div>
                        <input
                          id="roster-search"
                          type="search"
                          value={searchInput()}
                          onInput={(event) => setSearchInput(event.currentTarget.value)}
                          placeholder="输入 SIS ID 或邮箱"
                        />
                        <Button type="submit" tone="quiet">
                          搜索
                        </Button>
                      </div>
                    </form>
                  </search>
                </div>

                <Show
                  when={value().members.length > 0}
                  fallback={
                    <div class="empty-state roster-empty">
                      {emptyMessage(value(), status(), search())}
                      <Show when={value().page > pageCount()}>
                        <Button tone="quiet" onClick={() => setPage(1)}>
                          返回第一页
                        </Button>
                      </Show>
                    </div>
                  }
                >
                  <div class="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">SIS ID</th>
                          <th scope="col">邮箱</th>
                          <th scope="col">状态</th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={value().members}>
                          {(member) => (
                            <tr>
                              <td>{member.sisId}</td>
                              <td>{member.email ?? "—"}</td>
                              <td>{member.status === "active" ? "在读" : "已离课"}</td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                </Show>

                <Show when={pageCount() > 1} fallback={<p>共 {value().total} 人</p>}>
                  <nav class="roster-pagination" aria-label="成员分页">
                    <Button
                      type="button"
                      tone="quiet"
                      disabled={value().page <= 1}
                      onClick={() => setPage(value().page - 1)}
                    >
                      上一页
                    </Button>
                    <span>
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
