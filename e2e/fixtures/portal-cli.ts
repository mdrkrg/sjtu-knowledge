import { writeFileSync } from "node:fs";

const mode = process.env.FIXTURE_MODE;
process.stdout.write(`${JSON.stringify({ argv: process.argv.slice(2), env: process.env })}\n`);
process.stderr.write("fixture stderr\n");
if (mode === "hang") {
  process.on("SIGTERM", () => {});
  if (process.env.FIXTURE_READY) writeFileSync(process.env.FIXTURE_READY, String(process.pid));
  setInterval(() => {}, 1000);
}
