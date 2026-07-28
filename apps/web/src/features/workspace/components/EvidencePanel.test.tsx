import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileAsset } from "../model";
import { EvidencePanel } from "./EvidencePanel";
import { controller, workspace } from "./testHelpers";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const file: FileAsset = {
  id: "document/1",
  name: "Course notes.pdf",
  kind: "PDF",
  sizeBytes: 42,
  category: "",
  path: "local://notes.pdf",
  tags: [],
  status: "ready",
  statusDetail: "",
  parseStatus: "completed",
  enableStatus: "enabled",
  errorMessage: "",
  syncError: "",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  processedAt: "2026-01-01T00:00:00Z",
  currentStage: null,
  currentAttempt: null,
  knowledgeBaseId: "kb-1",
  retrievalSelected: true,
  uploadState: "uploaded",
  deleting: false,
  document: {
    parseAttempt: 1,
    revision: { markdownSha256: "hash", imageManifestSha256: null, mappingSchemaVersion: 2 },
    sections: [],
  },
};

function renderPreview() {
  const current = workspace({ files: [file] });
  const currentController = controller(current);
  currentController.state.previewFileId = file.id;
  render(() => (
    <EvidencePanel controller={currentController} evidenceRef={vi.fn()} onSection={vi.fn()} />
  ));
}

describe("EvidencePanel downloads", () => {
  it("opens the same-origin original-file route without exposing an opener", () => {
    renderPreview();

    const link = screen.getByRole("link", { name: "下载 Course notes.pdf" });
    expect(link.getAttribute("href")).toBe(
      "/api/documents/document%2F1/download?workspace_id=workspace-1",
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("rel")).toContain("noreferrer");
  });

  it("selects the direct link when Clipboard API is unavailable", async () => {
    vi.stubGlobal("navigator", {});
    renderPreview();

    fireEvent.click(screen.getByRole("button", { name: "复制 Course notes.pdf 下载链接" }));

    const directLink = screen.getByRole("textbox", { name: "Course notes.pdf 下载链接" });
    await waitFor(() => expect(document.activeElement).toBe(directLink));
    expect(screen.getByRole("status").textContent).toContain("链接已选中");
    expect((directLink as HTMLInputElement).selectionStart).toBe(0);
  });
});
