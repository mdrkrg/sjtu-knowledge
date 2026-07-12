import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchDocument, postChat } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("workspace API", () => {
  it("fetches a document through the shared Ky client", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: "zookeeper", name: "ZooKeeper", sections: [] }), {
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchDocument("zookeeper")).resolves.toMatchObject({ id: "zookeeper" });
    const request = (fetchMock.mock.calls as unknown as Array<[Request]>)[0]?.[0];
    expect(request).toBeInstanceOf(Request);
    if (!(request instanceof Request)) throw new Error("Ky must call fetch with a Request");
    expect(request.url).toContain("/api/documents/zookeeper");
  });

  it("posts snake_case chat payload and decodes the response", async () => {
    let payload: unknown;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      payload = await (input as Request).clone().json();
      return new Response(
        JSON.stringify({ id: "answer", role: "assistant", parts: [], references: [] }),
        { headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      postChat({ message: "What is ZooKeeper?", document_ids: ["zookeeper"] }),
    ).resolves.toMatchObject({ id: "answer" });
    const request = (fetchMock.mock.calls as unknown as Array<[Request]>)[0]?.[0];
    expect(request).toBeInstanceOf(Request);
    if (!(request instanceof Request)) throw new Error("Ky must call fetch with a Request");
    expect(request.url).toContain("/api/chat");
    expect(payload).toEqual({
      message: "What is ZooKeeper?",
      document_ids: ["zookeeper"],
    });
  });
});
