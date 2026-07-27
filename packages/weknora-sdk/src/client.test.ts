import { describe, expect, it } from "vitest";
import { SharedSpaceNotSelectedError, WeKnoraApiError, WeKnoraClient } from "./index.js";

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function mockClient(responder: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return responder(request);
  };
  return {
    requests,
    client: new WeKnoraClient({ baseUrl: "https://weknora.test/", apiKey: "workspace-key", fetch }),
  };
}

describe("WeKnoraClient", () => {
  it("uses the API prefix, authenticates, and unwraps data", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { organizations: [{ id: "org-7", name: "Research" }] } }),
    );

    const result = await client.sharedSpaces.list();

    expect(result).toEqual([{ id: "org-7", name: "Research" }]);
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/organizations");
    expect(requests[0]?.headers.get("X-API-Key")).toBe("workspace-key");
  });

  it("switches authentication credentials without mutating the original client", async () => {
    const authorization: Array<string | null> = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      authorization.push(request.headers.get("Authorization"));
      return json({ success: true, data: [] });
    };
    const client = new WeKnoraClient({ baseUrl: "https://weknora.test", apiKey: "old", fetch });

    await client.withAuth({ token: "workspace-token" }).knowledgeBases.list();
    await client.knowledgeBases.list();

    expect(authorization).toEqual(["Bearer workspace-token", null]);
  });

  it("scopes a distinct immutable client and preserves scope across client views", async () => {
    const requests: Request[] = [];
    const client = new WeKnoraClient({
      baseUrl: "https://weknora.test/",
      tokenProvider: {
        async getAccessToken() {
          return "token";
        },
        async setTokens() {},
        async clear() {},
      },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        requests.push(request);
        return json({ success: true, data: [] });
      },
    });
    const scoped = client.withWorkspace(7);
    const sharedSpaceClient = scoped.withSharedSpace("org/a");

    await client.knowledgeBases.list();
    await scoped.knowledgeBases.list({ headers: { "X-Tenant-ID": "8" } });
    await sharedSpaceClient.sharedSpaces.knowledgeBases();
    await scoped.withAuth({ token: "other" }).knowledgeBases.list();

    expect(requests.map((request) => request.headers.get("X-Tenant-ID"))).toEqual([
      null,
      "7",
      "7",
      "7",
    ]);
    expect(() => client.withWorkspace(0)).toThrow("workspaceId must be a positive safe integer");
  });

  it("requires selecting a Shared Space before using selected-context methods", () => {
    const { client } = mockClient(() => json({ success: true, data: [] }));

    expect(() => client.sharedSpaces.knowledgeBases()).toThrow(SharedSpaceNotSelectedError);
    expect(() => client.sharedSpaces.knowledgeBases()).toThrow(
      "No shared space is selected; call client.withSharedSpace(sharedSpaceId) first",
    );
  });

  it("sends hybrid search filters as JSON", async () => {
    const { client, requests } = mockClient(() => json({ success: true, data: [] }));

    await client.search.hybrid("kb/a", {
      query_text: "admission requirements",
      tag_ids: ["official"],
      disable_vector_match: true,
      match_count: 8,
    });

    expect(requests[0]?.url).toBe(
      "https://weknora.test/api/v1/knowledge-bases/kb%2Fa/hybrid-search",
    );
    expect(requests[0]?.method).toBe("POST");
    await expect(requests[0]?.json()).resolves.toMatchObject({
      query_text: "admission requirements",
      tag_ids: ["official"],
      disable_vector_match: true,
      match_count: 8,
    });
  });

  it("maps top-level pagination and repeats array query parameters", async () => {
    const { client, requests } = mockClient((request) => {
      if (request.url.includes("knowledge/batch")) return json({ success: true, data: [] });
      return json({ success: true, data: [], total: 12, page: 2, page_size: 5 });
    });

    const page = await client.knowledge.list("kb-1", { page: 2, pageSize: 5 });
    await client.knowledge.batch(["one", "two"]);

    expect(page).toEqual({ data: [], total: 12, page: 2, pageSize: 5 });
    expect(new URL(requests[1]?.url ?? "").searchParams.getAll("ids")).toEqual(["one", "two"]);
  });

  it("serializes knowledge filters using the API field names", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: [], has_more: false }),
    );

    const result = await client.knowledge.filter({
      keyword: "policy",
      fileTypes: ["pdf", "docx"],
      agentId: "agent-1",
    });

    const query = new URL(requests[0]?.url ?? "").searchParams;
    expect(query.get("file_types")).toBe("pdf,docx");
    expect(query.get("agent_id")).toBe("agent-1");
    expect(result).toEqual({ data: [], hasMore: false });
  });

  it("lists and retrieves parsed knowledge artifacts", async () => {
    const artifact = {
      knowledge_id: "knowledge-1",
      parse_attempt: 1,
      engine: "unknown",
      artifact_type: "markdown",
      format: "markdown",
      sha256: "artifact-hash",
      size: 10_311,
      content: "# Parsed document",
    };
    const { client, requests } = mockClient((request) => {
      if (request.url.includes("/artifacts")) {
        return json([
          {
            artifact_type: "markdown",
            format: "markdown",
            sha256: "artifact-hash",
            size: 10_311,
            created_at: "2026-07-17T11:39:57+08:00",
          },
        ]);
      }
      return json(artifact);
    });

    const artifacts = await client.knowledge.listArtifacts("knowledge/1");
    const result = await client.knowledge.getArtifact("knowledge/1", "markdown");

    expect(artifacts).toHaveLength(1);
    expect(result).toEqual(artifact);
    expect(requests.map((request) => request.url)).toEqual([
      "https://weknora.test/api/v1/knowledge/knowledge%2F1/artifacts",
      "https://weknora.test/api/v1/knowledge/knowledge%2F1/artifact?type=markdown",
    ]);
  });

  it("adds an optional artifact attempt and preserves RequestOptions", async () => {
    const controller = new AbortController();
    const { client, requests } = mockClient(() => json({ success: true, data: {} }));

    await client.knowledge.getArtifact("knowledge/1", "markdown", {
      attempt: 3,
      signal: controller.signal,
      headers: { "X-Trace-ID": "artifact-3" },
    });

    expect(requests[0]?.url).toBe(
      "https://weknora.test/api/v1/knowledge/knowledge%2F1/artifact?type=markdown&attempt=3",
    );
    expect(requests[0]?.signal.aborted).toBe(false);
    expect(requests[0]?.headers.get("X-Trace-ID")).toBe("artifact-3");
  });

  it("uploads files as multipart data", async () => {
    const { client, requests } = mockClient(() => json({ success: true, data: { id: "doc-1" } }));

    await client.knowledge.upload("kb-1", {
      file: new Blob(["hello"], { type: "text/plain" }),
      fileName: "notes/hello.txt",
      metadata: { source: "sdk" },
      enableMultimodel: false,
    });

    const form = await requests[0]?.formData();
    expect(form?.get("fileName")).toBe("notes/hello.txt");
    expect(form?.get("metadata")).toBe('{"source":"sdk"}');
    expect(form?.get("enable_multimodel")).toBe("false");
  });

  it("throws a typed error for HTTP and API failures", async () => {
    const { client } = mockClient(() =>
      json({ success: false, code: "forbidden", error: "no access" }, { status: 403 }),
    );

    const error = await client.knowledgeBases.get("private").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WeKnoraApiError);
    expect(error).toMatchObject({ status: 403, code: "forbidden", message: "no access" });
  });

  it("preserves a selected Shared Space in its immutable client view", async () => {
    const { client, requests } = mockClient((request) => {
      if (request.method === "POST") return json({ success: true, data: { id: "share-1" } });
      return json({ success: true, data: [] });
    });
    const preSelected = client.withSharedSpace("org-pre");

    await preSelected.sharedSpaces.knowledgeBases();
    await preSelected.sharedSpaces.agents();
    // selected() returns the organization details
    const sel = await preSelected.sharedSpaces.selected();

    expect(preSelected.sharedSpaces.selectedId).toBe("org-pre");
    expect(sel).toBeDefined();
    expect(requests.map((r) => r.url)).toEqual([
      "https://weknora.test/api/v1/organizations/org-pre/shared-knowledge-bases",
      "https://weknora.test/api/v1/organizations/org-pre/shared-agents",
      "https://weknora.test/api/v1/organizations/org-pre",
    ]);
  });

  it("sends a simplified cross-knowledge-base search", async () => {
    const { client, requests } = mockClient(() => json({ success: true, data: [] }));

    await client.search.knowledge({
      query: "what is RAG",
      knowledge_base_ids: ["kb-1", "kb-2"],
      knowledge_ids: ["k-1"],
    });

    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/knowledge-search");
    await expect(requests[0]?.json()).resolves.toEqual({
      query: "what is RAG",
      knowledge_base_ids: ["kb-1", "kb-2"],
      knowledge_ids: ["k-1"],
    });
  });

  it("runs knowledge search with a single knowledge_base_id", async () => {
    const { client, requests } = mockClient(() => json({ success: true, data: [] }));

    await client.search.knowledge({
      query: "find me",
      knowledge_base_id: "only-kb",
    });

    await expect(requests[0]?.json()).resolves.toMatchObject({
      query: "find me",
      knowledge_base_id: "only-kb",
    });
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/knowledge-search");
  });
});
