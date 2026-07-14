import { afterEach, describe, expect, it } from "vitest";
import type { ChatResponse, DocumentResponse, SessionDetail } from "./api";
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
const detail: SessionDetail = {
  id: "session-1",
  title: "ZooKeeper",
  workflow_id: "blank",
  created_at: "now",
  updated_at: "now",
  message_count: 0,
  messages: [],
};

function createController(overrides: Partial<WorkspaceApiClient> = {}) {
  const client: WorkspaceApiClient = {
    fetchDocument: async () => document,
    listSessions: async () => [{ ...detail }],
    createSession: async () => detail,
    fetchSession: async () => detail,
    renameSession: async () => ({ ...detail }),
    deleteSession: async () => undefined,
    streamChat: async (_sessionId, _request, handlers) => {
      handlers.start({ message_id: "m" });
      handlers.delta({ text: "Answer: " });
      handlers.complete(response);
    },
    ...overrides,
  };
  const seed = createMockWorkspaceState();
  seed.workspaces[0].sessions = [
    {
      id: detail.id,
      workspaceId: "workspace-1",
      title: detail.title,
      workflowId: "blank",
      messages: [],
      draft: "",
      responseStatus: "idle",
      responseError: null,
    },
  ];
  seed.workspaces[0].activeSessionId = detail.id;
  seed.workspaces[0].sessionStatus = "idle";
  const controller = createWorkspaceController(seed, client);
  controllers.push(controller);
  return controller;
}

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
});

describe("createWorkspaceController", () => {
  it("does not create a backend session until client bootstrap runs", async () => {
    let created = 0;
    const controller = createWorkspaceController(createMockWorkspaceState(), {
      fetchDocument: async () => document,
      listSessions: async () => [],
      createSession: async () => {
        created += 1;
        return detail;
      },
    });
    controllers.push(controller);

    expect(created).toBe(0);
    await controller.initializeSessions();

    expect(created).toBe(1);
    expect(controller.activeSession()?.id).toBe(detail.id);
    expect(controller.activeWorkspace()?.sessionStatus).toBe("idle");
  });
  it("coalesces document loads and stores full sections", async () => {
    let calls = 0;
    const controller = createController({
      fetchDocument: async () => {
        calls += 1;
        return document;
      },
    });
    await expect(
      Promise.all([
        controller.loadDocument("file-zookeeper"),
        controller.loadDocument("file-zookeeper"),
      ]),
    ).resolves.toEqual([true, true]);
    expect(calls).toBe(1);
    expect(controller.activeWorkspace()?.files[0].document?.sections).toEqual(document.sections);
  });

  it("streams progressive text and replaces it with cited completion", async () => {
    let request: unknown;
    const controller = createController({
      streamChat: async (_session, value, handlers) => {
        request = value;
        handlers.start({ message_id: "m" });
        handlers.delta({ text: "Answer: " });
        handlers.complete(response);
      },
    });
    controller.setDraft("What is ZooKeeper?");
    await expect(controller.sendMessage()).resolves.toBe(true);
    expect(request).toEqual({ message: "What is ZooKeeper?", document_ids: ["zookeeper"] });
    expect(controller.activeSession()?.messages.at(-1)?.content).toContainEqual({
      type: "claim",
      text: "ZooKeeper coordinates systems.",
      referenceIds: ["ref-1"],
    });
  });

  it("retains the user turn and drops provisional output after a stream error", async () => {
    const controller = createController({
      streamChat: async (_session, _request, handlers) => {
        handlers.error({ code: "provider_error", detail: "Provider failed" });
      },
    });
    controller.setDraft("Question");
    await expect(controller.sendMessage()).resolves.toBe(false);
    expect(controller.activeSession()?.messages.at(-1)?.role).toBe("user");
    expect(controller.activeSession()?.responseError).toBe("Provider failed");
  });
});
