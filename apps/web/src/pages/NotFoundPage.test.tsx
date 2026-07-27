import { Route, Router } from "@solidjs/router";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, it } from "vitest";
import { NotFoundPage } from "./NotFoundPage";

afterEach(cleanup);

it("explains an unmatched route and links back to the home page", () => {
  window.history.replaceState({}, "", "/unknown");
  render(() => (
    <Router>
      <Route path="/unknown" component={NotFoundPage} />
    </Router>
  ));

  expect(screen.getByText("404")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "页面不存在" })).toBeTruthy();
  expect(screen.getByText("当前路由没有匹配的页面。")).toBeTruthy();
  expect(screen.getByRole("link", { name: "返回首页" })).toHaveProperty("pathname", "/");
});
