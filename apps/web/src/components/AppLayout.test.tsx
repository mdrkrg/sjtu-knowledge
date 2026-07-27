import { Route, Router } from "@solidjs/router";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { AppLayout } from "./AppLayout";

afterEach(cleanup);

describe("AppLayout", () => {
  it("leaves the home route unwrapped", () => {
    render(() => (
      <Router root={(props) => <AppLayout {...props} />}>
        <Route path="/" component={() => <h1>Home content</h1>} />
      </Router>
    ));
    expect(screen.getByRole("heading", { name: "Home content" })).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();
  });

  it("wraps non-home content with navigation back to home", () => {
    window.history.replaceState({}, "", "/missing");
    render(() => (
      <Router root={(props) => <AppLayout {...props} />}>
        <Route path="/missing" component={() => <h1>Missing content</h1>} />
      </Router>
    ));
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("main").textContent).toContain("Missing content");
    expect(screen.getByRole("link", { name: "SJTU Knowledge Base" })).toHaveProperty(
      "pathname",
      "/",
    );
    expect(screen.getByRole("link", { name: "首页" })).toHaveProperty("pathname", "/");
  });
});
