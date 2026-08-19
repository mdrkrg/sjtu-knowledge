import { createInterface } from "node:readline/promises";
import type { DaemonDeps } from "./deps.ts";
import { recordGrant } from "./grant.ts";

export interface TerminalGrantOptions {
  baseUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  courseId: number;
  teacherEmail: string;
  /** Read one line of code input; defaults to a readline prompt on stdin. */
  readCode?: () => Promise<string>;
  print?: (message: string) => void;
}

/** Prompt for the code Canvas shows after the user authorizes. */
export function promptForCode(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return rl.question("Paste the authorization code shown by Canvas: ").finally(() => rl.close());
}

/**
 * Build the OAuth authorize link for the terminal grant flow. Canvas accepts
 * the OOB redirect URI without registering it on the developer key, so the
 * code is displayed on a page and pasted back into the terminal.
 */
export function buildAuthorizeUrl(
  baseUrl: string,
  clientId: string,
  redirectUri: string,
  scopes: string[],
): string {
  const url = new URL("/login/oauth2/auth", baseUrl);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  if (scopes.length > 0) url.searchParams.set("scope", scopes.join(" "));
  return url.toString();
}

/**
 * Run the terminal authorization flow: print the authorize link, read the
 * pasted code, exchange it for a token pair, and record a pending grant for
 * the course. The code is single use and expires after ten minutes.
 */
export async function runTerminalGrant(
  deps: DaemonDeps,
  options: TerminalGrantOptions,
): Promise<void> {
  const {
    baseUrl,
    clientId,
    redirectUri,
    scopes,
    courseId,
    teacherEmail,
    readCode = promptForCode,
    print = (message) => process.stdout.write(`${message}\n`),
  } = options;

  const url = buildAuthorizeUrl(baseUrl, clientId, redirectUri, scopes);
  print("Authorize the daemon in your browser, then paste the code back here.");
  print(`Open: ${url}`);
  print("The code is single use and expires after ten minutes.");

  const code = (await readCode()).trim();
  if (code === "") {
    throw new Error("no authorization code was entered");
  }

  const result = await deps.canvas.exchangeCode(code, redirectUri);
  if (result.refreshToken === undefined) {
    throw new Error("code exchange did not return a refresh token");
  }

  await recordGrant(deps, {
    courseId,
    teacherEmail,
    teacherSisUserId: null,
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
  });

  print(
    `Grant recorded for course ${courseId} (${teacherEmail}): status pending, credentials encrypted.`,
  );
  print("The daemon will provision this course on its next run (watch or provision-pending).");
}
