import { expect, test } from "@playwright/test";

// Optional contract test for an actual, separately built WeKnora SPA. All API
// responses are synthetic; the preview serves only the frontend under test.
const preview = process.env.LTI_E2E_NATIVE_PREVIEW;
test.skip(!preview, "Set LTI_E2E_NATIVE_PREVIEW to a local native SPA preview");

function landingUrl(hash: string): URL {
  const url = new URL(preview ?? "http://127.0.0.1/");
  expect(["127.0.0.1", "localhost", "[::1]"]).toContain(url.hostname);
  url.hash = hash;
  return url;
}

for (const wrongWorkspace of [false, true]) {
  test(`native LTI landing with ${wrongWorkspace ? "mismatched" : "matching"} /auth/me`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("weknora_token", "old-token");
      sessionStorage.setItem("weknora_pending_invite_token", "stale-invite");
    });

    if (wrongWorkspace) {
      await page.addInitScript(() => localStorage.setItem("weknora_selected_tenant_id", "1"));
    } else {
      // Home has no selected-tenant override but can still have chat selections.
      await page.addInitScript(() =>
        localStorage.setItem(
          "WeKnora_settings",
          JSON.stringify({
            selectedAgentId: "home-agent",
            selectedKnowledgeBases: ["home-kb"],
            selectedTags: [{ id: "home-tag", kbId: "home-kb" }],
            autoCheckUpdate: false,
          }),
        ),
      );
    }

    const calls: { path: string; bearer?: string; tenant?: string }[] = [];
    let settingsBeforeVerification: unknown;
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const headers = route.request().headers();
      calls.push({ path, bearer: headers.authorization, tenant: headers["x-tenant-id"] });

      if (
        !wrongWorkspace &&
        path.endsWith("/auth/me") &&
        settingsBeforeVerification === undefined
      ) {
        // Already clean before /me returns, not just rewritten on disk after
        // the mounted settings store has hydrated the old selections.
        settingsBeforeVerification = await page.evaluate(() =>
          JSON.parse(localStorage.getItem("WeKnora_settings") ?? "null"),
        );
      }

      const data = path.endsWith("/auth/me")
        ? {
            user: { id: "student", username: "student", tenant_id: 1 },
            tenant: { id: wrongWorkspace ? 1 : 2, name: "Course" },
            memberships: [{ tenant_id: 2, role: "viewer" }],
          }
        : [];
      await route.fulfill({ json: { success: true, data } });
    });

    const result = {
      success: true,
      user_id: "student",
      tenant_id: 2,
      token: "course-token",
      refresh_token: "course-refresh",
    };
    await page.route("**/lti/course/finish", (route) => route.fulfill({ json: result }));
    await page.goto(landingUrl("course_lti_code=test-code").href);

    if (wrongWorkspace) {
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole("alert")).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem("weknora_token"))).toBeNull();
      expect(calls.some((call) => call.path.endsWith("/knowledge-bases"))).toBe(false);
    } else {
      await expect
        .poll(() => calls.find((call) => call.path.endsWith("/knowledge-bases")))
        .toMatchObject({ bearer: "Bearer course-token", tenant: "2" });
      await expect(page).toHaveURL(/\/platform\/knowledge-bases$/);
      expect(settingsBeforeVerification).toMatchObject({
        selectedKnowledgeBases: [],
        selectedAgentId: "builtin-quick-answer",
        selectedTags: [],
        autoCheckUpdate: false,
      });
    }

    expect(calls.find((call) => call.path.endsWith("/auth/me"))).toMatchObject({
      bearer: "Bearer course-token",
      tenant: undefined,
    });
    expect(calls.some((call) => call.bearer === "Bearer old-token" || call.tenant === "1")).toBe(
      false,
    );
    expect(calls.some((call) => call.path.includes("/accept"))).toBe(false);
  });
}

test("reloading during verification stays inside the SPA without restoring the session", async ({
  page,
}) => {
  const base = landingUrl("course_lti_code=pending");
  let kbRequested = false;
  await page.route("**/api/v1/**", async (route) => {
    if (new URL(route.request().url()).pathname.endsWith("/knowledge-bases")) {
      kbRequested = true;
    }
    await route.fulfill({ json: { success: true, data: [] } });
  });

  const started = page.waitForRequest("**/api/v1/auth/me");
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route("**/api/v1/auth/me", async (route) => {
    await hold;
    await route.abort();
  });
  await page.route("**/lti/course/finish", (route) =>
    route.fulfill({
      json: {
        user_id: "student",
        tenant_id: 2,
        token: "pending",
        refresh_token: "pending-refresh",
      },
    }),
  );

  try {
    await page.goto(base.href, { waitUntil: "domcontentloaded" });
    await started;

    await expect(page.getByRole("status")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(base.pathname);
    expect(new URL(page.url()).hash).toBe("");
    expect(
      await page.evaluate(() => [
        localStorage.getItem("weknora_token"),
        localStorage.getItem("weknora_refresh_token"),
      ]),
    ).toEqual([null, null]);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/login(?:\?|$)/);
    expect(new URL(page.url()).pathname).toBe(new URL("login", base).pathname);
    expect(kbRequested).toBe(false);
  } finally {
    release();
  }
});

test("a token-pair fragment cannot establish a course session", async ({ page }) => {
  const legacy = { success: true, token: "old", refresh_token: "old-refresh", tenant_id: 2 };
  const payload = Buffer.from(JSON.stringify(legacy)).toString("base64url");
  const bearers: (string | undefined)[] = [];
  page.on("request", (request) => bearers.push(request.headers().authorization));

  await page.goto(landingUrl(`course_lti_result=${payload}`).href);

  await expect(page).toHaveURL(/\/login(?:[?#]|$)/);
  expect(bearers).not.toContain("Bearer old");
  expect(await page.evaluate(() => localStorage.getItem("weknora_token"))).toBeNull();
});

for (const kind of ["course_lti_code", "oidc_result"]) {
  test(`${kind} without a workspace`, async ({ page }) => {
    const paths: string[] = [];
    await page.addInitScript(() =>
      sessionStorage.setItem("weknora_pending_invite_token", "invite"),
    );
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      paths.push(path);
      const data = path.endsWith("/auth/me")
        ? { user: { id: "student", tenant_id: 2 }, tenant: { id: 2, name: "Course" } }
        : [];
      await route.fulfill({ json: { success: true, data } });
    });
    const result = { success: true, token: "test-token", refresh_token: "test-refresh" };
    if (kind === "course_lti_code") {
      await page.route("**/lti/course/finish", (route) => route.fulfill({ json: result }));
    }

    const hash =
      kind === "oidc_result"
        ? `${kind}=${Buffer.from(JSON.stringify(result)).toString("base64url")}`
        : "course_lti_code=once";
    await page.goto(landingUrl(hash).href);

    if (kind === "course_lti_code") {
      await expect(page.getByRole("alert")).toBeVisible();
      expect(paths.some((path) => path.endsWith("/auth/me"))).toBe(false);
      expect(
        await page.evaluate(() => [
          localStorage.getItem("weknora_token"),
          localStorage.getItem("weknora_refresh_token"),
        ]),
      ).toEqual([null, null]);
      expect(paths.some((path) => path.endsWith("/knowledge-bases"))).toBe(false);
    } else {
      await expect(page).toHaveURL(/\/platform\/knowledge-bases$/);
      expect(paths.some((path) => path.includes("/accept"))).toBe(true);
    }
  });
}
