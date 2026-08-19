/**
 * WeKnora DataSource SDK 集成测试脚本
 * 验证 list / get / triggerSync / listSyncLogs / getSyncLog 真实调用
 *
 * 运行方式: npx tsx packages/weknora-sdk/verify-datasource.ts
 */

import { inspect } from "node:util";

import { WeKnoraClient } from "./src/index.js";

const BASE_URL = process.env.WEKNORA_BASE_URL ?? "http://10.119.8.194:18081";
const API_KEY = process.env.WEKNORA_API_KEY;
if (!API_KEY) throw new Error("WEKNORA_API_KEY is required");
const KB_ID = "8dfb7980-e090-4155-89a2-d331bb83b212";
const DS_ID = "5ce47dd5-ba53-479f-8058-3fec233656ef";

// 不传 workspaceId，因为 kb_id 本身就是 workspace 级别的过滤条件。
// 如果服务端报 403，说明该路由要求 X-Tenant-ID，再补上。
const client = new WeKnoraClient({
  baseUrl: BASE_URL,
  apiKey: API_KEY,
});

function writeOutput(message: string) {
  process.stdout.write(`${message}\n`);
}

function writeError(message: string, error: unknown) {
  process.stderr.write(`${message} ${error instanceof Error ? error.message : String(error)}\n`);
}

function log(label: string, data: unknown) {
  writeOutput(`\n===== ${label} =====`);
  writeOutput(inspect(data, { depth: 5 }));
}

async function main() {
  let lastSyncLog: { id: string } | null = null;

  // 1. list
  const sources = await client.dataSources.list(KB_ID);
  log("1. list", { count: sources.length, sources });

  // 2. get
  const source = await client.dataSources.get(DS_ID);
  log("2. get", {
    id: source.id,
    name: source.name,
    type: source.type,
    status: source.status,
    hasConfig: source.config !== undefined,
    credentialsConfigured: source.credentials?.credentials.configured,
  });

  // 3. triggerSync
  try {
    lastSyncLog = await client.dataSources.triggerSync(DS_ID);
    log("3. triggerSync", { id: lastSyncLog.id, status: lastSyncLog.status });
  } catch (err) {
    writeError("3. triggerSync FAILED:", err);
  }

  // 4. listSyncLogs
  try {
    const logs = await client.dataSources.listSyncLogs(DS_ID, { limit: 5 });
    log("4. listSyncLogs", {
      count: logs.length,
      items: logs.map((l) => ({ id: l.id, status: l.status })),
    });
  } catch (err) {
    writeError("4. listSyncLogs FAILED:", err);
  }

  // 5. getSyncLog (if we have a log ID)
  const logId = lastSyncLog?.id;
  if (logId) {
    try {
      const syncLog = await client.dataSources.getSyncLog(logId);
      log("5. getSyncLog", {
        id: syncLog.id,
        status: syncLog.status,
        items_total: syncLog.items_total,
        items_created: syncLog.items_created,
        items_failed: syncLog.items_failed,
        error_message: syncLog.error_message || "(none)",
      });
    } catch (err) {
      writeError("5. getSyncLog FAILED:", err);
    }
  } else {
    writeOutput("\n===== 5. getSyncLog ===== SKIPPED (no log from triggerSync)");
  }
}

main()
  .then(() => writeOutput("\nIntegration test completed"))
  .catch((err: unknown) => {
    writeError("\nIntegration test failed:", err);
    process.exitCode = 1;
  });
