export const guideSteps = {
  connect: {
    title: "首次连接 Canvas",
    description: "连接后可查看你能管理的课程。每门课程仍需单独确认授权。",
  },
  authorize: {
    title: "授权一门课程",
    description:
      "确认授权后，系统会开通管理员权限、创建空间并更新内容与成员。各项处理需要时间，可分别查看进度。",
  },
  connection: {
    title: "重新连接并恢复课程",
    description: "重新连接 Canvas 后，按提示恢复本课程。已有内容保留，其他课程不会自动授权。",
  },
  pause: {
    title: "暂停课程同步",
    description:
      "暂停后，这门课不再开始新的内容与成员更新。已有内容、访问权限和课程授权保留，已开始的任务仍可能完成。",
  },
  resume: {
    title: "恢复课程同步",
    description: "恢复后，系统会继续更新本课程的内容与成员。已有内容保留，其他课程不受影响。",
  },
  resync: {
    title: "重新同步课程内容",
    description: "重新同步会再次更新本课程的资料，结果需要稍后查看。该操作不会手动重新同步成员。",
  },
  roster: {
    title: "查看只读成员快照",
    description:
      "成员名单来自最近一次同步，不是 Canvas 实时名单。筛选、搜索和翻页只改变显示，不修改成员或触发同步。",
  },
  revokeRemaining: {
    title: "还有其他教师时撤销授权",
    description: "撤销后，你不再管理这门课。其他已授权教师继续管理和同步，课程内容与学生访问保留。",
  },
  revokeLast: {
    title: "最后一位教师撤销授权",
    description:
      "撤销最后一份有效授权需要二次确认。删除完成后，空间与内容无法恢复，本课程学生无法再访问空间。其他课程不受影响。",
  },
} as const;

export type GuideDemo = keyof typeof guideSteps;
export type GuideDialog =
  | "authorize"
  | "recover"
  | "pause"
  | "resume"
  | "resync"
  | "revoke"
  | "delete";
export type GuideTarget =
  | "authorize"
  | "reconnect"
  | "recover"
  | "pause"
  | "resume"
  | "resync"
  | "roster"
  | "revoke"
  | "confirm"
  | "status"
  | "members"
  | "filter"
  | "search"
  | "next-page";

export const guideDialogCopy: Record<GuideDialog, { title: string; description: string }> = {
  authorize: {
    title: "授权 数据结构入门",
    description:
      "授权后，系统会同步这门课的内容与成员，并为你开通知识空间管理员权限。其他课程不会自动授权。",
  },
  recover: {
    title: "恢复 数据结构入门",
    description: "使用新的 Canvas 连接恢复本课程，保留已有内容。",
  },
  pause: {
    title: "暂停同步？",
    description: "暂停这门课新的内容与成员同步，保留已有内容和访问权限。已开始的任务仍可能完成。",
  },
  resume: {
    title: "恢复同步？",
    description: "解除暂停，继续更新本课程的内容与成员。更新需要时间。",
  },
  resync: { title: "重新同步？", description: "重新更新这门课的资料，不会手动重新同步成员。" },
  revoke: {
    title: "撤销授权？",
    description:
      "撤销你的本课程管理授权。其他教师仍有有效授权时，空间保留。最后一份授权需要再次确认永久删除。",
  },
  delete: {
    title: "永久删除 数据结构入门 的课程知识空间？",
    description:
      "你是最后一位有效授权教师。空间和内容将永久删除，无法恢复。删除完成后，4 名在读学生无法再访问空间。",
  },
};

export const guideTargetDescriptions: Partial<Record<GuideTarget, string>> = {
  reconnect:
    "连接失效时，点击<control>重新连接 Canvas</control>。已有课程内容保留，连接成功后仍需确认课程授权或恢复。",
  recover: "连接成功后，确认恢复本课程。原空间与内容保留。",
  filter: "切换在读与已离课筛选，查看上次同步保存的成员状态。",
  search: "按 SIS ID 或邮箱搜索快照中的成员，不会更新 Canvas 名单。",
  "next-page": "人数较多时可以翻页查看，不会修改成员权限。",
};
