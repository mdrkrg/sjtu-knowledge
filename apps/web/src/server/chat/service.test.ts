import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/shared/contracts";
import { AnswerGenerationTimeoutError } from "./generator";
import { RetrievalConfigurationError, RetrievalTimeoutError } from "./retrieval";
import { ChatService, type ChatTurnStateError } from "./service";

const sessionId = "10000000-0000-4000-8000-000000000001";
const userId = "user-1";
const turnId = "20000000-0000-4000-8000-000000000002";
const userMessage: ChatMessage = {
  id: "30000000-0000-4000-8000-000000000003",
  sequence: 1,
  role: "user",
  parts: [{ type: "text", text: "question" }],
  references: [],
  created_at: "2026-01-01T00:00:00.000Z",
  turn_id: turnId,
  turn_status: "pending",
};
const assistantMessage: ChatMessage = {
  id: "40000000-0000-4000-8000-000000000004",
  sequence: 2,
  role: "assistant",
  parts: [{ type: "text", text: "answer" }],
  references: [],
  created_at: "2026-01-01T00:00:01.000Z",
  turn_id: turnId,
  turn_status: "completed",
};

const service = () => ({
  workspaceId: 10001,
  listKnowledgeCatalog: vi.fn().mockResolvedValue({ knowledgeBases: [], files: [] }),
  client: { search: { retrieve: vi.fn() } },
});

const citationService = (markdown: string, result: { id: string; citations: unknown[] }) => ({
  workspaceId: 10001,
  listKnowledgeCatalog: vi.fn().mockResolvedValue({
    knowledgeBases: [{ id: "kb-1", name: "Base", summary_model_id: "chat-model" }],
    files: [
      {
        id: "knowledge-1",
        knowledgeBaseId: "kb-1",
        parseStatus: "completed",
        enableStatus: "enabled",
      },
    ],
  }),
  client: {
    search: {
      retrieve: vi.fn().mockResolvedValue({
        results: [
          {
            id: result.id,
            knowledge_id: "knowledge-1",
            content: markdown,
            score: 1,
            match_type: "vector",
            sub_chunk_id: [],
            parse_attempt: 1,
            artifact_sha256: createHash("sha256").update(markdown).digest("hex"),
            artifact_available: true,
            citations: result.citations,
          },
        ],
      }),
    },
    knowledgeBases: {
      list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 10001 }]),
    },
    knowledge: {
      get: vi.fn().mockResolvedValue({
        id: "knowledge-1",
        title: "Fixture",
        tenant_id: 10001,
        knowledge_base_id: "kb-1",
      }),
      getArtifact: vi.fn(async (_id: string, type: string, params?: { attempt?: number }) => ({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? markdown : "{}",
        parse_attempt: params?.attempt ?? 1,
      })),
      getChunk: vi.fn().mockResolvedValue({ id: "chunk-1", knowledge_id: "knowledge-1" }),
    },
  },
});

const serviceWithCitationUnit = () => {
  const markdown = "The verification codename is SJTU-E2E-7F31.";
  return citationService(markdown, {
    id: "result-1",
    citations: [
      {
        text: markdown,
        chunk_id: "chunk-1",
        knowledge_id: "knowledge-1",
        start_at: 0,
        end_at: [...markdown].length,
        content_revision: 0,
        chunk_type: "child",
        locatable: true,
      },
    ],
  });
};

/** A retrieval result with `content` but no citable citation projection. */
const serviceWithUncitableResult = () =>
  citationService("Uncitable provider context.", {
    id: "result-1",
    citations: [],
  });

const sessions = (status = "pending", messages = [userMessage]) => ({
  scope: vi.fn(() => ({ id: sessionId, workspace_id: "10001" })),
  getTurn: vi.fn(() => ({
    id: turnId,
    sessionId,
    idempotencyKey: "key-1",
    status,
    userMessageId: userMessage.id,
    assistantMessageId: status === "completed" ? assistantMessage.id : null,
    errorCode: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    heartbeatAt: "2026-01-01T00:00:00.000Z",
  })),
  messages: vi.fn(() => messages),
  isAutoTitlePending: vi.fn(() => false),
  setGeneratedTitle: vi.fn<() => { title: string } | null>(() => null),
  markTurnStreaming: vi.fn(),
  heartbeatTurn: vi.fn(),
  completeTurn: vi.fn(() => assistantMessage),
  terminateTurn: vi.fn(),
  addMessage: vi.fn(),
});

const request = (signal?: AbortSignal) => ({
  sessionId,
  userId,
  turnId,
  message: "question",
  signal,
});

const collect = async (chat: ChatService, signal?: AbortSignal) => {
  const events = [];
  for await (const event of chat.streamAnswer(request(signal))) events.push(event);
  return events;
};

describe("ChatService durable turns", () => {
  it("streams an already-persisted turn and atomically completes it without a second user message", async () => {
    const sessionStore = sessions();
    const generator = {
      async *stream() {
        yield "answer";
      },
    };

    const events = await collect(
      new ChatService(sessionStore as never, service() as never, generator),
    );

    expect(events.map((event) => event.name)).toEqual(["start", "delta", "complete"]);
    expect(events.every((event) => event.data.turn_id === turnId)).toBe(true);
    expect(events[0]).toEqual({
      name: "start",
      data: { turn_id: turnId, message_id: userMessage.id },
    });
    expect(events.at(-1)).toEqual({
      name: "complete",
      data: {
        turn_id: turnId,
        id: assistantMessage.id,
        role: "assistant",
        parts: [{ type: "text", text: "answer" }],
        references: [],
        citation_status: "complete",
      },
    });
    expect(sessionStore.markTurnStreaming).toHaveBeenCalledWith(turnId);
    expect(sessionStore.heartbeatTurn).toHaveBeenCalledWith(turnId);
    expect(sessionStore.completeTurn).toHaveBeenCalledWith(
      turnId,
      [{ type: "text", text: "answer" }],
      [],
      "complete",
      undefined,
      [],
    );
    expect(sessionStore.addMessage).not.toHaveBeenCalled();
    expect(sessionStore.terminateTurn).not.toHaveBeenCalled();
  });

  it("generates a title after a successful answer and before completion", async () => {
    const sessionStore = sessions();
    sessionStore.isAutoTitlePending.mockReturnValue(true);
    sessionStore.setGeneratedTitle.mockReturnValue({ title: "类型收窄方法" });
    const titleGenerator = {
      generate: vi.fn().mockResolvedValue("  类型收窄方法以及更多文字  "),
    };
    const generator = {
      async *stream() {
        yield "answer";
      },
    };

    const events = await collect(
      new ChatService(sessionStore as never, service() as never, generator, titleGenerator),
    );

    expect(events.map((event) => event.name)).toEqual(["start", "delta", "title", "complete"]);
    expect(titleGenerator.generate).toHaveBeenCalledWith(
      { query: "question", answer: "answer" },
      { signal: undefined },
    );
    expect(sessionStore.setGeneratedTitle).toHaveBeenCalledWith(
      sessionId,
      userId,
      "类型收窄方法以及更多文字",
    );
    expect(events[2]).toEqual({
      name: "title",
      data: { turn_id: turnId, title: "类型收窄方法" },
    });
  });

  it("truncates title input to the current question and 4,000 answer code points", async () => {
    const sessionStore = sessions();
    sessionStore.isAutoTitlePending.mockReturnValue(true);
    const titleGenerator = { generate: vi.fn().mockResolvedValue("title") };
    const longAnswer = "答".repeat(4_001);
    const generator = {
      async *stream() {
        yield longAnswer;
      },
    };

    await collect(
      new ChatService(sessionStore as never, service() as never, generator, titleGenerator),
    );

    expect(titleGenerator.generate).toHaveBeenCalledWith(
      { query: "question", answer: "答".repeat(4_000) },
      { signal: undefined },
    );
  });

  it("silently keeps auto-title pending when title generation fails", async () => {
    const sessionStore = sessions();
    sessionStore.isAutoTitlePending.mockReturnValue(true);
    const titleGenerator = { generate: vi.fn().mockRejectedValue(new Error("title unavailable")) };
    const generator = {
      async *stream() {
        yield "answer";
      },
    };

    const events = await collect(
      new ChatService(sessionStore as never, service() as never, generator, titleGenerator),
    );

    expect(events.map((event) => event.name)).toEqual(["start", "delta", "complete"]);
    expect(sessionStore.setGeneratedTitle).not.toHaveBeenCalled();
    expect(sessionStore.completeTurn).toHaveBeenCalled();
  });

  it("does not emit an AI title when a manual rename wins the write race", async () => {
    const sessionStore = sessions();
    sessionStore.isAutoTitlePending.mockReturnValue(true);
    sessionStore.setGeneratedTitle.mockReturnValue(null);
    const titleGenerator = { generate: vi.fn().mockResolvedValue("AI title") };
    const generator = {
      async *stream() {
        yield "answer";
      },
    };

    const events = await collect(
      new ChatService(sessionStore as never, service() as never, generator, titleGenerator),
    );

    expect(events.map((event) => event.name)).toEqual(["start", "delta", "complete"]);
    expect(sessionStore.setGeneratedTitle).toHaveBeenCalledWith(sessionId, userId, "AI title");
  });

  it("degrades a non-empty answer that omits citations despite available citation units", async () => {
    const sessionStore = sessions();
    const generator = {
      async *stream() {
        yield "The verification codename is SJTU-E2E-7F31.";
      },
    };

    const events = await collect(
      new ChatService(sessionStore as never, serviceWithCitationUnit() as never, generator),
    );

    expect(events.map((event) => event.name)).toEqual(["start", "delta", "warning", "complete"]);
    expect(events.at(-2)).toEqual({
      name: "warning",
      data: {
        turn_id: turnId,
        code: "citation_degraded",
        malformed_tag_count: 0,
        unknown_id_count: 0,
        duplicate_id_count: 0,
        unbound_tag_count: 0,
        missing_citation_count: 1,
      },
    });
    expect(events.at(-1)).toMatchObject({
      name: "complete",
      data: {
        citation_status: "degraded",
        citation_diagnostics: {
          malformedTagCount: 0,
          unknownIdCount: 0,
          duplicateIdCount: 0,
          unboundTagCount: 0,
          missingCitationCount: 1,
        },
        references: [],
      },
    });
    expect(sessionStore.completeTurn).toHaveBeenCalledWith(
      turnId,
      [{ type: "text", text: "The verification codename is SJTU-E2E-7F31." }],
      [],
      "degraded",
      {
        malformedTagCount: 0,
        unknownIdCount: 0,
        duplicateIdCount: 0,
        unboundTagCount: 0,
        missingCitationCount: 1,
      },
      expect.any(Array),
    );
  });

  it("keeps a no-citable-units answer complete with a neutral hint", async () => {
    const sessionStore = sessions();
    const generator = {
      async *stream() {
        yield "The codename is only available as uncitable context.";
      },
    };

    const events = await collect(
      new ChatService(sessionStore as never, serviceWithUncitableResult() as never, generator),
    );

    expect(events.map((event) => event.name)).toEqual(["start", "delta", "complete"]);
    expect(events.at(-1)).toMatchObject({
      name: "complete",
      data: {
        citation_status: "complete",
        citation_diagnostics: {
          malformedTagCount: 0,
          unknownIdCount: 0,
          duplicateIdCount: 0,
          unboundTagCount: 0,
          missingCitationCount: 0,
          noLocatableUnits: true,
        },
        references: [],
      },
    });
    expect(sessionStore.completeTurn).toHaveBeenCalledWith(
      turnId,
      expect.any(Array),
      [],
      "complete",
      {
        malformedTagCount: 0,
        unknownIdCount: 0,
        duplicateIdCount: 0,
        unboundTagCount: 0,
        missingCitationCount: 0,
        noLocatableUnits: true,
      },
      expect.any(Array),
    );
  });

  it("replays a completed turn from persistence without retrieval or generation", async () => {
    const sessionStore = sessions("completed", [userMessage, assistantMessage]);
    const upstream = service();
    const generator = { stream: vi.fn() };

    const events = await collect(
      new ChatService(sessionStore as never, upstream as never, generator as never),
    );

    expect(events).toEqual([
      { name: "start", data: { turn_id: turnId, message_id: userMessage.id } },
      {
        name: "complete",
        data: {
          turn_id: turnId,
          id: assistantMessage.id,
          role: "assistant",
          parts: assistantMessage.parts,
          references: assistantMessage.references,
          citation_status: "complete",
        },
      },
    ]);
    expect(upstream.listKnowledgeCatalog).not.toHaveBeenCalled();
    expect(generator.stream).not.toHaveBeenCalled();
    expect(sessionStore.markTurnStreaming).not.toHaveBeenCalled();
    expect(sessionStore.completeTurn).not.toHaveBeenCalled();
  });

  it("replays the persisted missing-citation warning", async () => {
    const degradedAssistant: ChatMessage = {
      ...assistantMessage,
      citation_status: "degraded",
      citation_diagnostics: {
        malformedTagCount: 0,
        unknownIdCount: 0,
        duplicateIdCount: 0,
        unboundTagCount: 0,
        missingCitationCount: 1,
      },
    };
    const sessionStore = sessions("completed", [userMessage, degradedAssistant]);

    const events = await collect(new ChatService(sessionStore as never, service() as never));

    expect(events.map((event) => event.name)).toEqual(["start", "warning", "complete"]);
    expect(events[1]).toMatchObject({
      name: "warning",
      data: { missing_citation_count: 1 },
    });
    expect(events[2]).toMatchObject({
      name: "complete",
      data: {
        citation_status: "degraded",
        citation_diagnostics: { missingCitationCount: 1 },
      },
    });
  });

  it.each<[string, ChatTurnStateError["code"], boolean]>([
    ["streaming", "TURN_IN_PROGRESS", true],
    ["failed", "TURN_FAILED", false],
    ["cancelled", "TURN_FAILED", false],
  ])("signals stable state errors for a %s turn", async (status, code, retryable) => {
    const chat = new ChatService(sessions(status) as never, service() as never);

    await expect(collect(chat)).rejects.toMatchObject({
      name: "ChatTurnStateError",
      code,
      retryable,
    } satisfies Partial<ChatTurnStateError>);
  });

  it("persists a failed terminal state and emits the shared error contract", async () => {
    const sessionStore = sessions();
    const generator = {
      async *stream(input: unknown): AsyncGenerator<string> {
        if (input) throw new Error("provider unavailable");
        yield "";
      },
    };

    const events = await collect(
      new ChatService(sessionStore as never, service() as never, generator),
    );

    expect(events.at(-1)).toEqual({
      name: "error",
      data: {
        turn_id: turnId,
        code: "provider_error",
        message: "回答服务暂时不可用，请稍后重试。",
        retryable: true,
      },
    });
    expect(sessionStore.terminateTurn).toHaveBeenCalledWith(turnId, "failed", "provider_error");
    expect(sessionStore.completeTurn).not.toHaveBeenCalled();
  });

  it("does not emit complete when cancellation wins the durable terminal race", async () => {
    const sessionStore = sessions();
    sessionStore.completeTurn.mockReturnValue(null as never);
    const generator = {
      async *stream() {
        yield "late answer";
      },
    };

    const events = await collect(
      new ChatService(sessionStore as never, service() as never, generator),
    );

    expect(events.map((event) => event.name)).toEqual(["start", "delta"]);
    expect(sessionStore.terminateTurn).not.toHaveBeenCalled();
  });

  it("persists retrieval configuration failures as non-retryable terminals", async () => {
    const sessionStore = sessions();
    const upstream = service();
    upstream.listKnowledgeCatalog.mockResolvedValue({
      knowledgeBases: [{ id: "kb-1", name: "Base" }],
      files: [
        {
          id: "knowledge-1",
          knowledgeBaseId: "kb-1",
          parseStatus: "completed",
          enableStatus: "enabled",
        },
      ],
    });
    upstream.client.search.retrieve.mockRejectedValue(new RetrievalConfigurationError());
    const generator = { stream: vi.fn() };

    const events = await collect(
      new ChatService(sessionStore as never, upstream as never, generator as never),
    );

    expect(events.at(-1)).toEqual({
      name: "error",
      data: {
        turn_id: turnId,
        code: "configuration_error",
        message: "回答服务配置异常，请联系管理员。",
        retryable: false,
      },
    });
    expect(sessionStore.terminateTurn).toHaveBeenCalledWith(
      turnId,
      "failed",
      "configuration_error",
    );
    expect(sessionStore.completeTurn).not.toHaveBeenCalled();
    expect(generator.stream).not.toHaveBeenCalled();
  });

  it("persists retrieval timeouts as retryable typed terminals", async () => {
    const sessionStore = sessions();
    const upstream = serviceWithCitationUnit();
    upstream.client.search.retrieve.mockRejectedValue(new RetrievalTimeoutError(130_000));
    const generator = { stream: vi.fn() };

    const events = await collect(
      new ChatService(sessionStore as never, upstream as never, generator as never),
    );

    expect(events.at(-1)).toEqual({
      name: "error",
      data: {
        turn_id: turnId,
        code: "retrieval_timeout",
        message: "资料检索超时，请重试。",
        retryable: true,
      },
    });
    expect(sessionStore.terminateTurn).toHaveBeenCalledWith(turnId, "failed", "retrieval_timeout");
    expect(sessionStore.completeTurn).not.toHaveBeenCalled();
    expect(generator.stream).not.toHaveBeenCalled();
  });

  it.each([
    "absolute",
    "idle",
  ] as const)("persists %s generation timeout as a retryable failure", async (kind) => {
    const sessionStore = sessions();
    const generator = {
      async *stream(): AsyncGenerator<string> {
        yield* [];
        throw new AnswerGenerationTimeoutError(kind, kind === "absolute" ? 120000 : 30000);
      },
    };

    const events = await collect(
      new ChatService(sessionStore as never, service() as never, generator),
    );

    expect(events.at(-1)).toEqual({
      name: "error",
      data: {
        turn_id: turnId,
        code: "generation_timeout",
        message: "回答服务响应超时，请重试。",
        retryable: true,
      },
    });
    expect(sessionStore.terminateTurn).toHaveBeenCalledWith(turnId, "failed", "generation_timeout");
    expect(sessionStore.completeTurn).not.toHaveBeenCalled();
  });

  it("cancels durable state when the stream consumer disconnects", async () => {
    const sessionStore = sessions();
    const generator = {
      async *stream() {
        yield "first";
        yield "second";
      },
    };
    const iterator = new ChatService(
      sessionStore as never,
      service() as never,
      generator,
    ).streamAnswer(request());

    await expect(iterator.next()).resolves.toMatchObject({ value: { name: "start" } });
    await iterator.return(undefined);

    expect(sessionStore.terminateTurn).toHaveBeenCalledWith(turnId, "cancelled");
    expect(sessionStore.completeTurn).not.toHaveBeenCalled();
  });

  it("cancels a pending durable turn when already aborted before network work", async () => {
    const sessionStore = sessions();
    const upstream = service();
    const controller = new AbortController();
    controller.abort();

    expect(
      await collect(
        new ChatService(sessionStore as never, upstream as never, {
          async *stream() {
            yield "unreachable";
          },
        }),
        controller.signal,
      ),
    ).toEqual([]);
    expect(sessionStore.terminateTurn).toHaveBeenCalledWith(turnId, "cancelled");
    expect(upstream.listKnowledgeCatalog).not.toHaveBeenCalled();
  });
});
