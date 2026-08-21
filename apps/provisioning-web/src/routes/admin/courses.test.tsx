import { MetaProvider } from "@solidjs/meta";
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminCourses from "./courses/index";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderPage = () =>
  render(() => (
    <MetaProvider>
      <AdminCourses />
    </MetaProvider>
  ));

describe("AdminCourses", () => {
  it("loads courses in the browser and renders an empty result", async () => {
    const fetchMock = vi.fn(async () => Response.json({ courses: [] }));
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/courses"));
    expect(await screen.findByText("暂无本地课程。")).toBeTruthy();
  });

  it("shows authorization failures instead of a blank page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Administrator access required", { status: 403 })),
    );

    renderPage();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "当前 Canvas 邮箱没有管理员权限",
    );
  });
});
