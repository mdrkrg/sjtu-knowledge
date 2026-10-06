import { cleanup, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { Alert, Button } from "./ui";

afterEach(cleanup);

describe("Portal controls", () => {
  it("disables loading buttons and restores their label", () => {
    const [loading, setLoading] = createSignal(false);
    render(() => (
      <Button tone="danger" loading={loading()}>
        提交
      </Button>
    ));
    const button = screen.getByRole("button", { name: "提交" });
    setLoading(true);
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(screen.getByLabelText("处理中")).toBeTruthy();
    setLoading(false);
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.textContent).toBe("提交");
  });

  it("announces an alert when its severity becomes dangerous", () => {
    const [tone, setTone] = createSignal<"warning" | "danger">("warning");
    render(() => <Alert tone={tone()}>异常</Alert>);
    const alert = screen.getByRole("status");
    setTone("danger");
    expect(screen.getByRole("alert")).toBe(alert);
  });
});
