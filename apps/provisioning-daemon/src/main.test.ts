import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

describe("native CLI validation before runtime initialization", () => {
  it("rejects invalid CLI input before loading environment or dependencies", async () => {
    const argv = ["poll-once"];
    const cwd = await mkdtemp(path.join(os.tmpdir(), "daemon-cli-validation-"));
    try {
      await writeFile(path.join(cwd, ".env"), "STORAGE=postgres\nDATABASE_URL=invalid\n");
      const entry = pathToFileURL(path.resolve(import.meta.dirname, "main.ts")).href;
      const script = `
        process.loadEnvFile = () => { throw new Error("ENV_FILE_MUST_NOT_BE_LOADED"); };
        process.argv = [process.execPath, ${JSON.stringify(entry)}, ...${JSON.stringify(argv)}];
        await import(${JSON.stringify(entry)});
      `;
      const result = await new Promise<{
        code: number | string | undefined;
        stdout: string;
        stderr: string;
      }>((resolve) => {
        execFile(
          process.execPath,
          ["--input-type=module", "-e", script],
          {
            cwd,
            env: {
              PATH: process.env.PATH,
              STORAGE: "invalid",
              ENV_FILE: ".env",
              NODE_ENV: "development",
            },
            timeout: 10_000,
          },
          (error, stdout, stderr) => resolve({ code: error?.code, stdout, stderr }),
        );
      });
      expect(result.code).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("prod mode");
      expect(result.stderr).not.toMatch(
        /ENV_FILE_MUST_NOT_BE_LOADED|STORAGE must|missing required|db\.query/u,
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
