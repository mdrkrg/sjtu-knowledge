export const AUTH_MAINTENANCE_BATCH_SIZE = 500;
export const AUTH_MAINTENANCE_MAX_BATCHES = 10;
export const AUTH_MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;
export const AUTH_MAINTENANCE_BACKLOG_RETRY_MS = 60 * 1000;

const deleteBatch = (sqlite, table, predicate, now, index = "") =>
  sqlite
    .prepare(
      `DELETE FROM ${table} WHERE id IN (
        SELECT id FROM ${table} ${index ? `INDEXED BY ${index}` : ""} WHERE ${predicate} LIMIT ?
      )`,
    )
    .run(now, AUTH_MAINTENANCE_BATCH_SIZE).changes;

const deleteBatches = (sqlite, table, candidates, now) => {
  let deleted = 0;
  let batches = 0;
  for (const { predicate, index } of candidates) {
    while (batches < AUTH_MAINTENANCE_MAX_BATCHES) {
      const changes = deleteBatch(sqlite, table, predicate, now, index);
      deleted += changes;
      batches += 1;
      if (changes < AUTH_MAINTENANCE_BATCH_SIZE) break;
    }
    if (batches === AUTH_MAINTENANCE_MAX_BATCHES) break;
  }
  const backlog = candidates.some(
    ({ predicate, index }) =>
      sqlite
        .prepare(
          `SELECT 1 FROM ${table} ${index ? `INDEXED BY ${index}` : ""} WHERE ${predicate} LIMIT 1`,
        )
        .get(now) !== undefined,
  );
  return { deleted, backlog };
};
export const runAuthMaintenance = (sqlite, now = new Date()) =>
  sqlite.transaction(() => {
    const timestamp = now.toISOString();
    const oauth = deleteBatches(
      sqlite,
      "app_oauth_transactions",
      [{ predicate: "expires_at <= ?" }],
      timestamp,
    );
    const sessions = deleteBatches(
      sqlite,
      "app_auth_sessions",
      [
        { predicate: "idle_expires_at <= ?" },
        {
          predicate: "revoked_at IS NOT NULL AND idle_expires_at > ?",
          index: "ix_app_auth_sessions_revoked_at",
        },
      ],
      timestamp,
    );
    return {
      oauthDeleted: oauth.deleted,
      sessionDeleted: sessions.deleted,
      backlog: oauth.backlog || sessions.backlog,
    };
  })();

export const startAuthMaintenanceScheduler = ({
  sqlite,
  log,
  now = () => new Date(),
  schedule = setTimeout,
  clear = clearTimeout,
}) => {
  let timer;
  let stopped = false;
  const scheduleNext = (delay) => {
    if (stopped) return;
    timer = schedule(execute, delay);
    timer?.unref?.();
  };
  const execute = () => {
    const startedAt = performance.now();
    try {
      const result = runAuthMaintenance(sqlite, now());
      log("info", "auth.maintenance.completed", {
        duration_ms: performance.now() - startedAt,
        oauth_deleted: result.oauthDeleted,
        session_deleted: result.sessionDeleted,
        backlog: result.backlog,
        result: "success",
      });
      scheduleNext(
        result.backlog ? AUTH_MAINTENANCE_BACKLOG_RETRY_MS : AUTH_MAINTENANCE_INTERVAL_MS,
      );
      return result;
    } catch (error) {
      log("error", "auth.maintenance.failed", {
        duration_ms: performance.now() - startedAt,
        oauth_deleted: 0,
        session_deleted: 0,
        backlog: true,
        result: "failure",
        error: {
          type: error instanceof Error ? error.name : "Error",
          code: "auth_maintenance_failed",
        },
      });
      scheduleNext(AUTH_MAINTENANCE_BACKLOG_RETRY_MS);
      return undefined;
    }
  };
  const initial = execute();
  return {
    initial,
    stop() {
      stopped = true;
      if (timer !== undefined) clear(timer);
      timer = undefined;
    },
  };
};
