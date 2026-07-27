import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { NotFoundPage } from "../pages/NotFoundPage";
import { AppLayout } from "./AppLayout";

afterEach(cleanup);

const renderAt = (path: string, child: () => unknown) => {
  const history = createMemoryHistory();
  history.set({ value: path });
  return render(() => (
    <MemoryRouter history={history}>
      <Route path="*" component={(props) => <AppLayout {...props}>{child() as never}</AppLayout>} />
    </MemoryRouter>
  ));
};

describe("application layout", () => {
  it("renders the home content without the secondary shell", () => {
    renderAt("/", () => <p>Workspace home</p>);

    expect(screen.getByText("Workspace home")).toBeTruthy();
    expect(screen.queryByText("SJTU Knowledge Base")).toBeNull();
  });

  it("wraps secondary routes with navigation", () => {
    renderAt("/missing", () => <NotFoundPage />);

    expect(screen.getByRole("heading", { name: "页面不存在" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "SJTU Knowledge Base" }).getAttribute("href")).toBe(
      "/",
    );
    expect(screen.getByRole("link", { name: "返回首页" }).getAttribute("href")).toBe("/");
  });
});
