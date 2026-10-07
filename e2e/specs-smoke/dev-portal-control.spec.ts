import { request as httpRequest } from "node:http";
import { expect, test } from "@playwright/test";
import { parsePortalAction, startPortalControl } from "../dev/portal-control.ts";

const command = { type: "command", command: "poll-once", dryRun: false };

async function client(origin: string) {
  const root = await fetch(origin);
  const cookie = root.headers.get("set-cookie")?.split(";")[0] ?? "";
  return {
    cookie,
    post: (action: unknown, overrides: Record<string, string> = {}) =>
      fetch(`${origin}/api/actions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          Cookie: cookie,
          ...overrides,
        },
        body: JSON.stringify(action),
      }),
    state: async () =>
      (await (await fetch(`${origin}/api/state`, { headers: { Cookie: cookie } })).json()) as {
        ready: boolean;
        job: { status: string; output: string };
      },
  };
}

test("action schema rejects arbitrary argv, unknown fields and missing confirmations", () => {
  expect(parsePortalAction(command)).toEqual(command);
  expect(parsePortalAction({ type: "reset", mode: "gallery", confirm: true })).toEqual({
    type: "reset",
    mode: "gallery",
  });
  expect(
    parsePortalAction({ type: "command", command: "retention-cleanup", dryRun: true }),
  ).toMatchObject({ dryRun: true });
  for (const input of [
    null,
    [],
    { ...command, argv: ["--loop"] },
    { ...command, dryRun: "true" },
    { ...command, command: "watch" },
    { ...command, confirm: "yes" },
    { type: "reset", mode: "gallery" },
    { ...command, command: "retention-cleanup" },
    { type: "login", role: "root" },
    { type: "drop-student", courseId: -1 },
    { type: "fail-next-provision", token: "arbitrary" },
    { type: "toString" },
  ])
    expect(() => parsePortalAction(input)).toThrow();
});

test("loopback HTTP requires Host, Origin, session cookie, method, JSON and bounded body", async () => {
  let calls = 0;
  const control = await startPortalControl({
    port: 0,
    page: "console",
    state: () => ({ mode: "interactive", courses: [] }),
    execute: async () => {
      calls++;
    },
  });
  try {
    const c = await client(control.origin);
    expect(c.cookie).toMatch(/^portal_sandbox_session=/u);
    const root = await fetch(control.origin);
    expect(root.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Strict");
    expect(root.headers.get("access-control-allow-origin")).toBeNull();
    const invalidHeaders: Record<string, string>[] = [
      { Origin: "http://evil.local" },
      { Origin: "" },
      { Cookie: "" },
      { Cookie: "portal_sandbox_session=wrong" },
    ];
    for (const headers of invalidHeaders) {
      expect((await c.post(command, headers)).status, JSON.stringify(headers)).toBe(403);
    }
    // fetch overwrites Host; use the raw HTTP client to exercise DNS-rebinding protection.
    const badHost = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(control.origin, { headers: { Host: "evil.local" } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    expect(badHost).toBe(403);
    expect((await fetch(`${control.origin}/api/state`)).status).toBe(403);
    expect((await c.post(command, { "Content-Type": "text/plain" })).status).toBe(400);
    expect((await c.post({ ...command, data: "x".repeat(5000) })).status).toBe(400);
    expect((await c.post({ ...command, argv: [] })).status).toBe(400);
    expect(
      (await fetch(`${control.origin}/api/actions`, { headers: { Cookie: c.cookie } })).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${control.origin}/api/actions`, {
          method: "POST",
          headers: { Cookie: c.cookie, Origin: control.origin, "Content-Type": "application/json" },
          body: "{",
        })
      ).status,
    ).toBe(400);
    expect(calls).toBe(0);
  } finally {
    await control.close();
  }
});

test("concurrent actions serialize; jobs retain a bounded tail and failures are not success", async () => {
  let release = () => {};
  let calls = 0;
  const control = await startPortalControl({
    port: 0,
    page: "console",
    state: () => ({ mode: "interactive", courses: [] }),
    execute: async (_action, output) => {
      calls++;
      output("x".repeat(50_000));
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      throw new Error("fixture failure");
    },
  });
  try {
    const c = await client(control.origin);
    const responses = await Promise.all([c.post(command), c.post(command)]);
    expect(responses.map((response) => response.status).sort()).toEqual([202, 409]);
    expect(calls).toBe(1);
    expect((await c.state()).job.status).toBe("running");
    release();
    await expect.poll(async () => (await c.state()).job.status).toBe("failed");
    const job = (await c.state()).job;
    expect(job.output).toHaveLength(32_768);
    expect(job.output).toContain("fixture failure");
  } finally {
    release();
    await control.close();
  }
});

test("gallery refuses mutations and reset failure blocks all actions until a successful reset", async () => {
  let failReset = true;
  const control = await startPortalControl({
    port: 0,
    page: "console",
    state: () => ({ mode: "gallery", courses: [] }),
    execute: async (action) => {
      if (action.type === "reset" && failReset) throw new Error("partial reset");
      return "ok";
    },
  });
  try {
    const c = await client(control.origin);
    for (const action of [
      command,
      { type: "fail-next-provision" },
      { type: "drop-student", courseId: 1 },
    ])
      expect((await c.post(action)).status).toBe(409);
    expect((await c.post({ type: "reset", mode: "interactive", confirm: true })).status).toBe(202);
    await expect.poll(async () => (await c.state()).job.status).toBe("failed");
    expect((await c.state()).ready).toBe(false);
    expect((await c.post({ type: "login", role: "teacher" })).status).toBe(409);
    failReset = false;
    expect((await c.post({ type: "reset", mode: "gallery", confirm: true })).status).toBe(202);
    await expect.poll(async () => (await c.state()).job.status).toBe("succeeded");
    expect((await c.state()).ready).toBe(true);
  } finally {
    await control.close();
  }
});

test("old world requires reset, and close aborts and awaits in-flight execution", async () => {
  let ready = false;
  let aborted = false;
  const control = await startPortalControl({
    port: 0,
    page: "console",
    state: () => ({ mode: "interactive", courses: [], ready }),
    execute: async (_action, _output, signal) => {
      await new Promise<void>((resolve) =>
        signal.addEventListener(
          "abort",
          () => {
            aborted = true;
            setTimeout(resolve, 50);
          },
          { once: true },
        ),
      );
    },
  });
  const c = await client(control.origin);
  expect((await c.post(command)).status).toBe(409);
  ready = true;
  expect((await c.post(command)).status).toBe(202);
  await control.close();
  expect(aborted).toBe(true);
  await expect(fetch(control.origin)).rejects.toThrow();
});

test("incomplete action body cannot start a job or block shutdown indefinitely", async () => {
  let calls = 0;
  const control = await startPortalControl({
    port: 0,
    page: "console",
    state: () => ({ mode: "interactive", courses: [] }),
    execute: async () => {
      calls++;
    },
  });
  try {
    const c = await client(control.origin);
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(
        `${control.origin}/api/actions`,
        {
          method: "POST",
          headers: {
            Cookie: c.cookie,
            Origin: control.origin,
            "Content-Type": "application/json",
            "Content-Length": 100,
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
          req.destroy();
        },
      );
      req.on("error", reject);
      req.write("{");
    });
    expect(status).toBe(400);
    expect(calls).toBe(0);
  } finally {
    await control.close();
  }
});
