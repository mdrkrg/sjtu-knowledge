import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const roots = process.argv.slice(2);
if (roots.length === 0) throw new Error("At least one Hermetic Test root is required");

const forbidden = [
  { label: "focused test", pattern: /\b(?:(?:describe|it|test)\.only|fdescribe|fit)\b/ },
  { label: "skipped test", pattern: /\b(?:(?:describe|it|test)\.skip|xdescribe|xit|xtest)\b/ },
  { label: "todo test", pattern: /\b(?:describe|it|test)\.todo\b/ },
  { label: "conditional test", pattern: /\b(?:describe|it|test)\.(?:runIf|skipIf)\b/ },
  { label: "retried test", pattern: /\bretry\s*:/ },
];
const findings = [];

function visit(path) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      visit(child);
      continue;
    }
    if (!entry.name.match(/\.test\.(?:ts|tsx)$/) || entry.name.includes(".db.test.")) continue;
    const source = readFileSync(child, "utf8");
    for (const { label, pattern } of forbidden) {
      const match = pattern.exec(source);
      if (match)
        findings.push(`${child}:${source.slice(0, match.index).split("\n").length}: ${label}`);
    }
  }
}

for (const root of roots) visit(root);
if (findings.length > 0) {
  process.stderr.write(`${findings.join("\n")}\n`);
  process.exitCode = 1;
}
