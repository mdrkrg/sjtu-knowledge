import { afterEach, describe, expect, it } from "vitest";
import type { ChatResponse, DocumentResponse } from "./api";
import {
  createWorkspaceController,
  type WorkspaceApiClient,
  type WorkspaceController,
} from "./createWorkspaceController";
import { createMockWorkspaceState } from "./mock-data";

const controllers: WorkspaceController[] = [];
const document: DocumentResponse = {
  id: "zookeeper",
  name: "ZooKeeper",
  sections: [
    {
      id: "zookeeper-abstract",
      heading: "Abstract",
      level: 2,
      markdown: "## Abstract\nZooKeeper coordinates systems.",
    },
  ],
};
const response: ChatResponse = {
  id: "answer",
  role: "assistant",
  references: [
    {
      id: "ref-1",
      ordinal: 1,
      document_id: "zookeeper",
      section_id: "zookeeper-abstract",
      evidence: { start: 12, end: 42, text: "ZooKeeper coordinates systems." },
    },
  ],
  parts: [
    { type: "text", text: "Answer: " },
    { type: "claim", text: "ZooKeeper coordinates systems.", reference_ids: ["ref-1"] },
  ],
};

function createController(
  client: WorkspaceApiClient = {
    fetchDocument: async () => document,
    postChat: async () => response,
  },
) {
  const controller = createWorkspaceController(createMockWorkspaceState(), client);
  controllers.push(controller);
  return controller;
}

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
});

describe("createWorkspaceController", () => {
  it("coalesces document loads and stores full sections", async () => {
    let calls = 0;
    const controller = createController({
      fetchDocument: async () => {
        calls += 1;
        return document;
      },
      postChat: async () => response,
    });
    await expect(
      Promise.all([
        controller.loadDocument("file-zookeeper"),
        controller.loadDocument("file-zookeeper"),
      ]),
    ).resolves.toEqual([true, true]);
    expect(calls).toBe(1);
    expect(controller.activeWorkspace()?.files[0].document?.sections).toEqual(document.sections);
    expect(controller.documentStatus("file-zookeeper")).toBe("loaded");
  });

  it("sends eligible backend IDs once and maps claims to file sections", async () => {
    let request: unknown;
    const controller = createController({
      fetchDocument: async () => document,
      postChat: async (value) => {
        request = value;
        return response;
      },
    });
    controller.setDraft("What is ZooKeeper?");
    await expect(controller.sendMessage()).resolves.toBe(true);
    expect(request).toEqual({ message: "What is ZooKeeper?", document_ids: ["zookeeper"] });
    const answer = controller.activeSession()?.messages.at(-1);
    expect(answer?.content).toContainEqual({
      type: "claim",
      text: "ZooKeeper coordinates systems.",
      referenceIds: ["ref-1"],
    });
    expect(answer?.references).toEqual([
      {
        id: "ref-1",
        ordinal: 1,
        fileId: "file-zookeeper",
        sectionId: "zookeeper-abstract",
        evidence: { start: 12, end: 42, text: "ZooKeeper coordinates systems." },
      },
    ]);
  });

  it("keeps the user turn and surfaces the retry error for malformed or failed responses", async () => {
    const malformed: ChatResponse = {
      ...response,
      parts: [{ type: "claim", text: "Broken", reference_ids: ["missing"] }],
    };
    const controller = createController({
      fetchDocument: async () => document,
      postChat: async () => malformed,
    });
    controller.setDraft("Question");
    await expect(controller.sendMessage()).resolves.toBe(false);
    expect(controller.activeSession()?.messages.at(-1)?.role).toBe("user");
    expect(controller.activeSession()?.responseError).toBe("回答生成失败，请重试。");
  });

  it("fails locally when no referenced backend document is available", async () => {
    const seed = createMockWorkspaceState();
    seed.workspaces[0].referencedFileIds = [];
    const controller = createWorkspaceController(seed, {
      fetchDocument: async () => document,
      postChat: async () => response,
    });
    controllers.push(controller);
    controller.setDraft("Question");
    await expect(controller.sendMessage()).resolves.toBe(false);
    expect(controller.activeSession()?.responseError).toBe("回答生成失败，请重试。");
  });
});
