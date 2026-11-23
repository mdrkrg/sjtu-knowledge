import { expect, test } from "@playwright/test";
import { portalUrl } from "../harness/config.ts";

test("Portal URLs derive from their origin and base path", () => {
  expect(portalUrl({ portalOrigin: "http://portal.test", portalBasePath: "" })).toBe(
    "http://portal.test/",
  );
  expect(
    portalUrl({ portalOrigin: "http://portal.test", portalBasePath: "/provisioning" }, "courses"),
  ).toBe("http://portal.test/provisioning/courses");
});
