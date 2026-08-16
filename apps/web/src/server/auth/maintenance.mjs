export const AUTH_MAINTENANCE_BATCH_SIZE = 500;
export const AUTH_MAINTENANCE_MAX_BATCHES = 10;
export const AUTH_MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;
export const AUTH_MAINTENANCE_BACKLOG_RETRY_MS = 60 * 1000;

const deleteBatch = async (database, table, predicate, now) => {
  const result = await database.pool.query(
    `DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE ${predicate} LIMIT $2)`,
    [now, AUTH_MAINTENANCE_BATCH_SIZE],
  );
  return result.rowCount ?? 0;
};

const deleteBatches = async (database, table, predicates, now) => {
  let deleted = 0;
  let batches = 0;
  for (const predicate of predicates) {
    while (batches < AUTH_MAINTENANCE_MAX_BATCHES) {
      const changes = await deleteBatch(database, table, predicate, now);
      deleted += changes;
      batches += 1;
      if (changes < AUTH_MAINTENANCE_BATCH_SIZE) break;
    }
    if (batches === AUTH_MAINTENANCE_MAX_BATCHES) break;
  }
  const backlog = await Promise.all(
    predicates.map(async (predicate) => {
      const result = await database.pool.query(
        `SELECT 1 FROM ${table} WHERE ${predicate} LIMIT 1`,
        [now],
      );
      return result.rowCount !== 0;
    }),
  );
  return { deleted, backlog: backlog.some(Boolean) };
};

export const runAuthMaintenance = async (database, now = new Date()) => {
  const timestamp = now.toISOString();
  const oauth = await deleteBatches(
    database,
    "app_oauth_transactions",
    ["expires_at <= $1"],
    timestamp,
  );
  const sessions = await deleteBatches(
    database,
    "app_auth_sessions",
    ["idle_expires_at <= $1", "revoked_at IS NOT NULL AND idle_expires_at > $1"],
    timestamp,
  );
  return {
    oauthDeleted: oauth.deleted,
    sessionDeleted: sessions.deleted,
    backlog: oauth.backlog || sessions.backlog,
  };
};

export const startAuthMaintenanceScheduler = ({
  database,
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
  const execute = async () => {
    const startedAt = performance.now();
    try {
      const result = await runAuthMaintenance(database, now());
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
