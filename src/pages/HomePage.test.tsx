import { Route, Router } from "@solidjs/router";
import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { HomePage } from "./HomePage";

describe("HomePage", () => {
  it("renders the starter UI and API demo link", () => {
    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect(screen.getByText("SJTU Knowledge Base")).toBeTruthy();
    expect(screen.getByRole("button", { name: "开始使用" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "开始使用" }).getAttribute("href")).toBe("/api-demo");
  });
});
