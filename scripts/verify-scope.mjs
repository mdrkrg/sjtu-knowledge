#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

const globalPaths = new Set([
  ".dockerignore",
  ".gitlab-ci.yml",
  ".npmrc",
  "biome.json",
  "justfile",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "prek.toml",
]);

const globalPrefixes = ["patches/", "scripts/"];
const ignoredPrefixes = ["apps/web/", "docs/", "tmp/"];
const containerPrefixes = ["apps/", "packages/"];
const tasks = new Set(["check", "verify"]);

function fail(message) {
  process.stderr.write(`verify-scope: ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = { base: "origin/main", dryRun: false, full: false, task: "check" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--base") {
      index += 1;
      options.base = argv[index];
    } else if (arg === "--task") {
      index += 1;
      options.task = argv[index];
    } else if (arg === "--full") {
      options.full = true;
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--help") {
      process.stdout.write(
        "Usage: node scripts/verify-scope.mjs [--task check|verify] [--base <ref>] [--full] [--dry-run]\n",
      );
      process.exit(0);
    } else {
      fail(`unknown option: ${arg}`);
    }
  }
  if (!options.base) fail("--base requires a git ref");
  if (!tasks.has(options.task)) fail(`unknown task: ${options.task}`);
  return options;
}

function git(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) return null;
  return result.stdout;
}

function changedFiles(base) {
  const mergeBase = git(["merge-base", base, "HEAD"]);
  if (mergeBase === null || mergeBase.trim() === "") return null;
  const tracked = git(["diff", "--name-only", mergeBase.trim(), "--"]);
  const untracked = git(["ls-files", "--others", "--exclude-standard"]);
  if (tracked === null || untracked === null) return null;
  const files = new Set();
  for (const line of `${tracked}\n${untracked}`.split("\n")) {
    const file = line.trim();
    if (file !== "") files.add(file);
  }
  return [...files].sort();
}

function readManifest(dir) {
  return JSON.parse(readFileSync(path.join(root, dir, "package.json"), "utf8"));
}

function discoverWorkspaces() {
  const found = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") {
      continue;
    }
    if (existsSync(path.join(root, entry.name, "package.json"))) {
      found.push(entry.name);
      continue;
    }
    for (const child of readdirSync(path.join(root, entry.name), { withFileTypes: true })) {
      if (!child.isDirectory()) continue;
      const dir = `${entry.name}/${child.name}`;
      if (existsSync(path.join(root, dir, "package.json"))) found.push(dir);
    }
  }
  return found
    .filter((dir) => !hasIgnoredPrefix(`${dir}/`))
    .map((dir) => ({ dir, name: readManifest(dir).name }))
    .filter((workspace) => typeof workspace.name === "string" && workspace.name !== "")
    .sort((left, right) => left.dir.localeCompare(right.dir));
}

function workspaceFor(file) {
  return workspaces.find(({ dir }) => file === dir || file.startsWith(`${dir}/`)) ?? null;
}

function workspaceDependencies(workspace) {
  const manifest = readManifest(workspace.dir);
  const ranges = { ...manifest.dependencies, ...manifest.devDependencies };
  return Object.entries(ranges)
    .filter(([, range]) => typeof range === "string" && range.startsWith("workspace:"))
    .map(([name]) => name);
}

function hasIgnoredPrefix(pathname) {
  return ignoredPrefixes.some((prefix) => pathname.startsWith(prefix));
}

function ignored(file) {
  if (hasIgnoredPrefix(file)) return true;
  if (!file.endsWith(".md")) return false;
  const workspace = workspaceFor(file);
  return workspace === null || !file.startsWith(`${workspace.dir}/src/`);
}

function addMissingDependencies(selected) {
  let added = true;
  while (added) {
    added = false;
    for (const name of [...selected.keys()]) {
      const workspace = workspaces.find((candidate) => candidate.name === name);
      if (workspace === undefined) continue;
      for (const dependencyName of workspaceDependencies(workspace)) {
        if (selected.has(dependencyName)) continue;
        const dependency = workspaces.find((candidate) => candidate.name === dependencyName);
        if (dependency === undefined) continue;
        if (existsSync(path.join(root, dependency.dir, "dist"))) continue;
        selected.set(dependencyName, [`missing ${dependency.dir}/dist`]);
        added = true;
      }
    }
  }
}

function scope(options) {
  if (options.full) return { filters: [], reason: "--full requested" };
  const files = changedFiles(options.base);
  if (files === null) return { filters: [], reason: `cannot diff against ${options.base}` };
  const selected = new Map();
  for (const file of files) {
    if (globalPaths.has(file) || globalPrefixes.some((prefix) => file.startsWith(prefix))) {
      return { filters: [], reason: "root configuration changed" };
    }
    if (ignored(file)) continue;
    const workspace = workspaceFor(file);
    if (workspace === null) {
      if (containerPrefixes.some((prefix) => file.startsWith(prefix))) {
        return { filters: [], reason: `unmapped workspace path ${file}` };
      }
      continue;
    }
    const triggers = selected.get(workspace.name) ?? [];
    triggers.push(file);
    selected.set(workspace.name, triggers);
  }
  if (selected.size === 0) return { filters: null, reason: "no workspace changes" };
  addMissingDependencies(selected);
  const names = [...selected.keys()].sort();
  const filters = names.flatMap((name) => ["--filter", `...${name}`]);
  const reason = names.map((name) => `${name} (${selected.get(name).join(", ")})`).join("; ");
  return { filters, reason };
}

const workspaces = discoverWorkspaces();
const options = parseArgs(process.argv.slice(2));
const { filters, reason } = scope(options);
if (filters === null) {
  process.stdout.write(
    `verify-scope: ${reason} against ${options.base}; nothing to ${options.task}\n`,
  );
  process.exit(0);
}
const args = ["-r", "--workspace-concurrency=4", "--stream", ...filters, "run", options.task];
process.stdout.write(`verify-scope: ${reason}\n`);
process.stdout.write(`verify-scope: pnpm ${args.join(" ")}\n`);
if (options.dryRun) process.exit(0);
const result = spawnSync("pnpm", args, { cwd: root, stdio: "inherit" });
process.exit(result.status ?? 1);
