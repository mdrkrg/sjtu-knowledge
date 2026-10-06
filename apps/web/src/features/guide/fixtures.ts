import type { ChatMessage, CitationPoint } from "@/features/workspace/model";

const evidence = "选题应在第 10 周前确定。";
const document = `# 课程项目说明\n\n项目分为选题、资料整理、原型展示和最终报告四个阶段。\n\n${evidence}\n\n请在展示前一周提交完整报告。`;

export const guideFixture = {
  question: "期末项目有哪些阶段？什么时候需要完成选题？",
  answer: "期末项目分为选题、资料整理、原型展示和最终报告四个阶段。选题应在第 10 周前确定。",
  selection: "选题应在第 10 周前确定。",
  editedCard: "第 10 周前确定项目选题，并提前准备资料。",
  followups: [
    {
      question: "资料整理阶段要做什么？",
      answer: "收集与选题相关的资料，记录关键观点和出处，整理成可用于报告的笔记。",
    },
    {
      question: "原型展示应该包含哪些内容？",
      answer: "展示项目目标、设计思路和核心功能，并说明当前进展与后续计划。",
    },
    {
      question: "最终报告什么时候提交？",
      answer: "请在展示前一周提交完整报告，记得检查引用出处与项目总结。",
    },
  ],
  document,
  fileName: "课程项目说明.md",
  evidence: {
    start: document.indexOf(evidence),
    end: document.indexOf(evidence) + evidence.length,
    text: evidence,
  },
};

export const guideCitation: CitationPoint = {
  key: "guide-citation",
  ordinal: 1,
  referenceIds: ["guide-reference"],
  snapshot: { text: evidence, raw: evidence },
  spans: [],
};

export function guideMessage(text: string, complete: boolean): ChatMessage {
  return {
    id: "guide-answer",
    role: "assistant",
    deliveryState: complete ? "complete" : "streaming",
    content: complete
      ? [{ type: "claim", text, referenceIds: ["guide-reference"], citations: [guideCitation] }]
      : [{ type: "text", text }],
  };
}
