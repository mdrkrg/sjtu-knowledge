import type { TeacherCourseSummary } from "@/shared/course-center";
import type { GuideDemo } from "./steps";

export type GuideContext =
  | { kind: "course"; course: TeacherCourseSummary }
  | { kind: "connection"; status: "none" | "expired" }
  | { kind: "statuses" };

export const courseStatusDefinitions = [
  {
    label: "我的授权",
    description: "你是否已授权本课程，以及管理员权限是否已开通或撤销。每位教师需要分别授权。",
  },
  {
    label: "课程空间",
    description: "知识空间的创建、可用、归档或删除状态。空间可用不代表你的管理员权限已开通。",
  },
  { label: "内容同步", description: "Canvas 课程资料更新到知识空间的进度和结果，与成员同步分开。" },
  {
    label: "成员同步",
    description: "Canvas 名单同步及成员访问权限更新的结果。成员快照可能晚于 Canvas 当前名单。",
  },
  {
    label: "同步控制",
    description:
      "本课程的更新是否暂停。暂停保留已有内容和访问，只阻止新的内容与成员同步，已开始的任务仍可能完成。",
  },
];

export const guideTopics = {
  statuses: {
    title: "课程状态说明",
    description: "授权、空间、内容与成员分别更新。",
    next: "",
    demos: [],
  },
  connect: {
    title: "首次连接 Canvas",
    description: "连接 Canvas，查看你可管理的课程。每门课程都需要单独授权。",
    next: "点击<control>连接 Canvas</control>，连接完成后选择课程并确认授权。",
    demos: ["connect"],
  },
  connection: {
    title: "连接与课程恢复",
    description:
      "Canvas 连接失效或权限不足时，需要重新连接。你的课程共用这份连接，已有课程内容会保留。",
    next: "点击<control>重新连接 Canvas</control>，完成后按提示恢复课程。重新连接不会自动授权其他课程，也不能恢复 Canvas 已取消的权限。",
    demos: ["connection"],
  },
  authorize: {
    title: "授权课程说明",
    description:
      "授权后，系统会同步本课程的资料与成员，并为你开通知识空间管理员权限。每位教师需要分别授权。",
    next: "点击<control>授权课程</control>，阅读说明后确认。开通与同步需要时间，可在卡片中查看各项进度。",
    demos: ["authorize"],
  },
  progress: {
    title: "开通进度说明",
    description:
      "权限开通、空间创建、内容同步和成员同步分别进行。空间可用时，其他步骤仍可能正在处理中。",
    next: "稍后点击<control>刷新状态</control>查看进度。长时间没有变化时，请联系管理员。",
    demos: [],
  },
  manage: {
    title: "日常同步管理",
    description: "课程空间已可用。可以查看资料与成员的同步结果和更新时间。",
    next: "需要核对名单时，点击<control>查看成员快照</control>。需要调整课程更新时，可查看暂停、恢复和内容同步的说明。",
    demos: [],
  },
  pause: {
    title: "暂停同步说明",
    description:
      "暂停后，这门课不再开始新的内容与成员同步。已有内容和访问权限保留，已开始的同步可能继续完成。",
    next: "需要暂时停止更新时，点击<control>暂停同步</control>。其他已授权教师和管理员也可以恢复同步。",
    demos: ["pause"],
  },
  resume: {
    title: "恢复同步说明",
    description:
      "课程同步已暂停，已有内容与访问权限保留。恢复后，系统会继续更新本课程的内容与成员。",
    next: "点击<control>恢复同步</control>并确认。更新需要时间，稍后可刷新状态查看结果。",
    demos: ["resume"],
  },
  resync: {
    title: "内容同步说明",
    description: "内容同步显示课程资料的更新结果。部分成功或失败时，已有资料可能仍可使用。",
    next: "查看同步结果与更新时间。页面提供<control>重新同步</control>时，可请求更新课程内容。该操作不会手动重新同步成员。",
    demos: ["resync"],
  },
  roster: {
    title: "成员快照说明",
    description:
      "本课程的成员信息来自最近一次同步，不是 Canvas 实时名单。同步部分成功时，也可能已有成员记录。",
    next: "点击<control>查看成员快照</control>核对名单。筛选、搜索和翻页不会修改成员或触发同步。持续异常时，请联系管理员。",
    demos: ["roster"],
  },
  revoke: {
    title: "撤销后的权限与空间",
    description:
      "撤销后，你不再管理本课程。其他教师仍有有效授权时，空间和学生访问保留。如果你同时是本课学生，只要空间保留，仍可按学生身份访问。",
    next: "若撤销的是最后一份有效授权，系统会再次确认永久删除。删除完成后，课程内容不可恢复，本课程学生也无法再访问空间。",
    demos: ["revokeRemaining", "revokeLast"],
  },
  revokeFailed: {
    title: "撤销未完成",
    description: "撤销没有成功，卡片仍显示撤销失败。你的管理权限、课程空间与已同步内容保持不变。",
    next: "联系管理员处理，并提供课程名称和课程代码。在撤销完成前，课程按当前授权状态继续运行。",
    demos: [],
  },
  creationError: {
    title: "课程空间创建失败",
    description: "课程空间未能创建完成，可能需要管理员排查。",
    next: "点击<control>复制报障信息</control>并联系管理员。页面提供<control>重新授权</control>时，可更新 Canvas 连接后重试。",
    demos: [],
  },
  deleting: {
    title: "课程空间正在删除",
    description: "课程空间与资料正在删除，尚未完成。",
    next: "稍后点击<control>刷新状态</control>查看结果。长时间未完成时，请联系管理员。",
    demos: [],
  },
  deleteError: {
    title: "课程空间删除未完成",
    description: "课程空间尚未成功删除，需要管理员处理。已撤销的管理权限不会恢复。",
    next: "点击<control>复制报障信息</control>并联系管理员。",
    demos: [],
  },
  purged: {
    title: "课程空间已清除",
    description: "课程空间和已索引资料已经删除，无法恢复。",
    next: "需要重新使用这门课时，用<control>重新授权</control>重建空间并同步资料。这会创建新的空间，不会找回已删除的内容。",
    demos: [],
  },
  archived: {
    title: "课程只读保留",
    description: "课程已结课归档，知识空间只读保留。",
    next: "需要重新开通课程时，请联系管理员。",
    demos: [],
  },
  invisible: {
    title: "Canvas 中课程不可见",
    description: "你目前无法从 Canvas 查看或管理这门课程。这里仍显示已有授权和空间状态。",
    next: "联系管理员核对课程和身份。页面仍提供<control>撤销授权</control>时，可以撤销自己的管理授权。",
    demos: [],
  },
} satisfies Record<
  string,
  { title: string; description: string; next: string; demos: GuideDemo[] }
>;

export type GuideTopic = keyof typeof guideTopics;
export const otherGuideTopics: GuideTopic[] = [
  "authorize",
  "connection",
  "pause",
  "resume",
  "resync",
  "roster",
  "revoke",
];

export function defaultGuideTopic(context: GuideContext): GuideTopic {
  if (context.kind === "statuses") return "statuses";
  if (context.kind === "connection") return context.status === "none" ? "connect" : "connection";
  const course = context.course;
  if (!course.canvasVisible) return "invisible";
  if (course.provisioningStatus === "deleting") return "deleting";
  if (course.provisioningStatus === "delete_error") return "deleteError";
  if (course.provisioningStatus === "purged") return "purged";
  if (course.provisioningStatus === "archived") return "archived";
  if (["revoking", "revoked"].includes(course.authorizationStatus ?? "")) return "revoke";
  if (course.authorizationStatus === "revoke_failed") return "revokeFailed";
  if (course.provisioningStatus === "error") return "creationError";
  if (course.provisioningStatus === "reauthorize") return "connection";
  if (!course.authorizationStatus) return "authorize";
  if (
    course.authorizationStatus === "pending" ||
    course.provisioningStatus === "pending" ||
    !course.workspaceAvailable
  )
    return "progress";
  if (course.syncPausedAt) return "resume";
  if (["failed", "partial"].includes(course.contentSyncStatus ?? "")) return "resync";
  if (course.rosterSyncStatus !== "success") return "roster";
  return "manage";
}
