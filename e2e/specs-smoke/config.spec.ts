import { expect, test } from "@playwright/test";
import { portalUrl, webUrl } from "../harness/config.ts";

test("application URLs derive from their origin and base path", () => {
  expect(webUrl({ webOrigin: "http://web.test", webBasePath: "" })).toBe("http://web.test/");
  expect(webUrl({ webOrigin: "http://web.test", webBasePath: "/web" }, "/api/session")).toBe(
    "http://web.test/web/api/session",
  );
  expect(
    portalUrl({ portalOrigin: "http://portal.test", portalBasePath: "/provisioning" }, "courses"),
  ).toBe("http://portal.test/provisioning/courses");
});
