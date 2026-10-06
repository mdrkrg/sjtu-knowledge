import { css } from "styled-system/css";
import type { TeacherCourseSummary } from "@/shared/course-center";
import { styles } from "@/styles/ui";
import {
  authorizationStatus,
  contentStatus,
  rosterStatus,
  StatusBadge,
  type StatusView,
  syncControlStatus,
  workspaceStatus,
} from "./course-status";

export function CourseStatusGrid(props: { course: TeacherCourseSummary }) {
  return (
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

function formatTime(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value),
  );
}
