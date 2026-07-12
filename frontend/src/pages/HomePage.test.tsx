import { Route, Router } from "@solidjs/router";
import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { HomePage } from "./HomePage";

describe("HomePage", () => {
  it("renders the workspace product screen", () => {
    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect(screen.getByRole("button", { name: "资料与会话" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "ZooKeeper 阅读" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "发送" })).toBeTruthy();
  });
});
