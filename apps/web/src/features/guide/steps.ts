export const guideSteps = {
  intro: {
    title: "欢迎进入教程模式",
    description:
      "这是示例演示，不会修改你的内容。点击<control>开始</control>了解如何提问、核对引用和整理卡片。",
    progress: "使用指引",
  },
  input: {
    title: "输入你的问题",
    description: "在聊天框中描述你想了解的课程内容。",
    progress: "1 / 6",
  },
  answer: {
    title: "发送并等待回答",
    description: "点击发送后，助手会根据课程资料逐步生成回答。",
    progress: "2 / 6",
  },
  source: {
    title: "核对引用原文",
    description: "在原文面板查看高亮段落，核对回答的依据。",
    progress: "3 / 6",
  },
  card: {
    title: "划词创建卡片",
    description: "选中对话中的重点，点击创建卡片并保存，方便之后回顾。",
    progress: "4 / 6",
  },
  edit: {
    title: "编辑已有卡片",
    description: "点击卡片的编辑按钮，补充自己的理解后保存。",
    progress: "5 / 6",
  },
  locate: {
    title: "从卡片回到来源消息",
    description: "点击卡片内容，即可回到创建这张卡片时的来源消息，重新查看上下文。",
    progress: "6 / 6",
  },
} as const;

export type GuideStep = keyof typeof guideSteps;
export type GuideTarget =
  | "intro"
  | "composer"
  | "send"
  | "answer"
  | "citation"
  | "source"
  | "selection"
  | "create-card"
  | "card"
  | "edit-card"
  | "editor"
  | "latest-message"
  | "card-link"
  | "source-message";

export const guideTargetDescriptions: Partial<Record<GuideTarget, string>> = {
  send: "输入问题后，点击发送按钮提问。",
  answer: "助手会先检索课程资料，再逐步生成回答。",
  citation: "回答中的数字角标连接到支持这段回答的课程原文。",
  selection: "选中回答中需要保留的文字。",
  "create-card": "点击选区旁的<control>创建卡片</control>，将选中的文字整理成卡片。",
  "edit-card": "点击卡片的编辑按钮，修改卡片内容。",
  "latest-message": "对话内容较多时，可以通过卡片回到来源消息。",
  "card-link": "点击卡片内容，回到对应的来源消息。",
};

export const guideEditorDescriptions = {
  create: "确认或修改卡片内容后，点击<control>保存</control>。",
  edit: "补充自己的理解后，点击<control>保存</control>。",
} as const;
