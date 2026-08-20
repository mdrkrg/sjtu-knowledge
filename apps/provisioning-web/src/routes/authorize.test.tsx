import { MetaProvider } from "@solidjs/meta";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import Authorize from "./authorize";

describe("Authorize", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("loads courses after the page mounts", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        courses: [
          {
            id: 42,
            name: "Data Structures",
            code: "CS101",
            workflowState: "available",
            termName: "2026 Autumn",
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetch);

    render(() => (
      <MetaProvider>
        <Authorize />
      </MetaProvider>
    ));

    expect(await screen.findByText(/Data Structures/)).toBeDefined();
    expect(fetch).toHaveBeenCalledWith("/api/authorize/courses");
  });
});
