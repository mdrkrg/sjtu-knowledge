import type { GrantStatus } from "@sjtu-knowledge/provisioning-core";
import { Title } from "@solidjs/meta";
import { createResource, For, Show } from "solid-js";
import {
  authorizationStatus,
  contentStatus,
  dlqDisposition,
  managementRetries,
  retryDisposition,
  rosterStatus,
  StatusBadge,
  workspaceStatus,
} from "@/components/course-status";
import { Alert } from "@/components/ui";

export default function AdminCourseDetail(props: { params: { courseId: string } }) {
  const [detail] = createResource(async () => {
    const response = await fetch(`/api/admin/courses/${props.params.courseId}`);
    if (!response.ok) throw new Error("无法加载课程详情");
    return response.json() as Promise<{
      grant: {
        status: GrantStatus;
        courseName: string;
        courseCode: string;
        lastSyncError: string | null;
        tenantId: string | null;
        kbId: string | null;
        dsId: string | null;
        syncPauseAttempts: number;
        syncPauseNextRetryAt: string | null;
        syncPauseExhaustedAt: string | null;
        syncPauseLastError: string | null;
        syncRequestAttempts: number;
        syncRequestNextRetryAt: string | null;
        syncRequestExhaustedAt: string | null;
        syncRequestLastError: string | null;
        credentialPushAttempts: number;
        credentialPushNextRetryAt: string | null;
        credentialPushExhaustedAt: string | null;
        credentialPushLastError: string | null;
        deleteAttempts: number;
        deleteNextRetryAt: string | null;
        deleteExhaustedAt: string | null;
        deleteLastError: string | null;
      } | null;
      teachers: Array<{
        teacherEmail: string;
        status: string;
        revokeAttempts: number;
        revokeNextRetryAt: string | null;
        revokeExhaustedAt: string | null;
        revokeLastError: string | null;
      }>;
      roster: Array<{ status: string; error: string | null; runAt: string }>;
      content: Array<{
        status: string;
        error: string | null;
        startedAt: string;
        finishedAt: string | null;
      }>;
      dlq: Array<{
        id: number;
        operation: string;
        error: string | null;
        retries: number;
        nextRetryAt: string;
        createdAt: string;
      }>;
    }>;
  });
  return (
    <main>
      <Title>课程诊断</Title>
      <header class="page-header">
        <div>
          <p class="eyebrow">Read-only diagnostics</p>
          <h1>课程 {props.params.courseId}</h1>
          <p>供给、内容同步、成员同步和 DLQ 只读状态。</p>
        </div>
        <div class="course-card__links">
          <a href={`/admin/courses/${props.params.courseId}/roster`}>查看成员快照</a>
          <a href="/admin/courses">返回课程列表</a>
        </div>
      </header>
      <Show when={detail()}>
        {(value) => (
          <>
            <section class="course-card">
              <h2>{value().grant?.courseName || `Canvas 课程 ${props.params.courseId}`}</h2>
              <p>{value().grant?.courseCode || "未记录 code"}</p>
              <StatusBadge
                status={workspaceStatus(
                  value().grant?.status ?? null,
                  Boolean(value().grant?.tenantId && value().grant?.kbId && value().grant?.dsId),
                )}
              />
              <Show when={value().grant?.lastSyncError}>
                <Alert tone="danger">{value().grant?.lastSyncError}</Alert>
              </Show>
            </section>
            <Show when={value().grant}>
              {(grant) => (
                <Show when={managementRetries(grant()).length > 0}>
                  <section class="course-card">
                    <h2>管理操作重试（只读）</h2>
                    <p>由 daemon 收敛循环在实体上重试；已耗尽的需运维人工处理。</p>
                    <For each={managementRetries(grant())}>
                      {(retry) => (
                        <div class="alert alert--warning">
                          <strong>{retry.label}</strong>
                          <StatusBadge status={retryDisposition(retry.exhaustedAt)} />
                          <span>attempts {retry.attempts}</span>
                          <span>next {retry.nextRetryAt ?? "—"}</span>
                          <Show when={retry.lastError}>
                            <span>{retry.lastError}</span>
                          </Show>
                        </div>
                      )}
                    </For>
                  </section>
                </Show>
              )}
            </Show>
            <section class="course-card">
              <h2>教师授权</h2>
              <For each={value().teachers} fallback={<p>无记录</p>}>
                {(teacher) => (
                  <p>
                    {teacher.teacherEmail} ·{" "}
                    <StatusBadge status={authorizationStatus(teacher.status)} />
                    <Show when={teacher.revokeExhaustedAt}>
                      <StatusBadge status={retryDisposition(teacher.revokeExhaustedAt)} />
                    </Show>
                    <Show when={teacher.revokeLastError}>
                      <span> {teacher.revokeLastError}</span>
                    </Show>
                  </p>
                )}
              </For>
            </section>
            <section class="course-card">
              <h2>内容同步</h2>
              <For each={value().content} fallback={<p>尚未开始</p>}>
                {(entry) => (
                  <p>
                    <StatusBadge status={contentStatus(entry.status)} />{" "}
                    {entry.finishedAt ?? entry.startedAt} {entry.error ?? ""}
                  </p>
                )}
              </For>
            </section>
            <section class="course-card">
              <h2>成员同步</h2>
              <For each={value().roster} fallback={<p>尚无记录</p>}>
                {(entry) => (
                  <p>
                    <StatusBadge status={rosterStatus(entry.status)} /> {entry.runAt}{" "}
                    {entry.error ?? ""}
                  </p>
                )}
              </For>
            </section>
            <section class="course-card">
              <h2>DLQ（只读）</h2>
              <p>恢复由运维人员通过 daemon 命令受控执行。Portal 不调度或执行重放。</p>
              <For each={value().dlq} fallback={<p>无待处理条目</p>}>
                {(entry) => (
                  <div class="alert alert--warning">
                    <strong>{entry.operation}</strong>
                    <StatusBadge status={dlqDisposition(entry.error)} />
                    <span>{failureCategory(entry.operation)}</span>
                    <span>retries {entry.retries}</span>
                    <span>next {entry.nextRetryAt}</span>
                    <span>created {entry.createdAt}</span>
                    <Show when={entry.error}>
                      <span>{entry.error}</span>
                    </Show>
                  </div>
                )}
              </For>
            </section>
          </>
        )}
      </Show>
    </main>
  );
}

function failureCategory(operation: string): string {
  if (operation.includes("member") || operation.includes("roster")) return "成员收敛失败";
  if (operation.includes("delete")) return "删除失败";
  return "供给失败";
}
