# PostgreSQL 迁移与 Compose 部署规格

**规格编号：** SPEC-DB-001
**Author:** Oh My Pi
**Date:** 2026-08-16
**Status:** Approved
**适用范围：** `apps/web`、根工作区依赖、数据库迁移、容器与 Compose 配置

## Problem Statement

当前应用数据库是 SQLite。Web 服务通过 `better-sqlite3` 使用同步数据库 API，schema 和迁移脚本依赖 SQLite 方言、SQLite 元数据查询、`PRAGMA`、同步事务及本地数据库文件路径。现有完整 Compose 只启动 Web 和 SQLite volume，容器入口还会在每个 Web 容器启动时执行 SQLite migration。

这使应用无法使用 PostgreSQL 的并发、连接池和标准服务化部署能力，也使 Web 容器扩容、独立数据库运维和开发/测试环境隔离变得困难。用户需要一个全新的 PostgreSQL 应用数据库、可重复执行的容器部署方案，以及不依赖 SQLite 文件的开发方式。

本次切换不导入已有 SQLite 数据。部署方如需保留旧文件，须在应用切换前自行归档；应用切换后不得继续读取、双写或自动搬迁 SQLite 数据。

## Solution

将应用数据库迁移到 PostgreSQL 18，使用 `pg` 连接池和 Drizzle PostgreSQL 适配器。把现有最终业务 schema 作为新的 PostgreSQL baseline，不再执行 SQLite migration 链。

完整 Compose 提供单机、单 Web 副本的自包含部署：PostgreSQL、一次性 migrate 服务和 Web 服务。PostgreSQL 健康后由 migrate 服务执行 baseline/migrations；migrate 成功后 Web 才启动。PostgreSQL 只加入内部网络，不默认发布宿主机端口，并使用命名 volume 持久化。

开发 Compose 只启动开发 PostgreSQL；Web 仍由宿主机上的 `pnpm dev` 运行。测试 PostgreSQL 通过独立 Compose profile 与开发数据库隔离。

## User Stories

1. As a developer, I want the application to connect to PostgreSQL through `DATABASE_URL`, so that local and deployed environments use the same database contract.
2. As a developer, I want development Compose to start only PostgreSQL, so that I can run the Web dev server natively with fast hot reload and normal debugger behavior.
3. As a developer, I want a separate test PostgreSQL service, so that tests never delete or mutate development data.
4. As a deployer, I want a complete Compose stack containing PostgreSQL, migrations, and Web, so that a fresh host can start the application without a manually managed database process.
5. As a deployer, I want PostgreSQL health to gate migrations, so that schema setup does not race database initialization.
6. As a deployer, I want Web startup to depend on successful migration completion, so that the application never accepts traffic against an uninitialized schema.
7. As a deployer, I want migrations to run in a dedicated one-shot service, so that multiple Web replicas do not independently race DDL execution.
8. As a deployer, I want PostgreSQL data to live in a named persistent volume, so that recreating containers does not erase application data.
9. As a security-conscious operator, I want PostgreSQL absent from the host network by default, so that the database is not accidentally exposed externally.
10. As a local operator, I want default development PostgreSQL credentials of `postgres` / `postgres` and database `sjtu_knowledge`, so that the stack works after checkout without inventing connection values.
11. As a deployment operator, I want environment variables to override all default database values, so that production credentials are not coupled to repository defaults.
12. As a security-conscious operator, I want application encryption keys and provider credentials to remain explicitly configured, so that database convenience defaults do not create insecure application secrets.
13. As a database operator, I want the PostgreSQL major version pinned to 18, so that image updates do not silently change the on-disk database format.
14. As a database operator, I want a committed PostgreSQL baseline, so that a new database can be initialized deterministically from repository state.
15. As a maintainer, I want the old SQLite migration chain removed from the active migration path, so that the repository has one authoritative database model.
16. As a maintainer, I want migration execution to be idempotent, so that restarting a failed or completed deployment does not reapply successful migrations.
17. As a maintainer, I want migration failures to return a non-zero process status, so that Compose does not start Web after an incomplete schema change.
18. As a maintainer, I want the database client to expose an asynchronous Drizzle PostgreSQL database boundary, so that service code no longer depends on SQLite-specific synchronous handles.
19. As a maintainer, I want all database callers migrated to async query and transaction semantics, so that request handling does not block the Node event loop with SQLite APIs.
20. As a maintainer, I want authentication maintenance to use PostgreSQL-safe bounded deletes, so that cleanup remains idempotent and does not depend on SQLite `INDEXED BY` or synchronous transactions.
21. As a maintainer, I want timestamps stored as PostgreSQL `timestamptz`, so that ordering and expiry comparisons use database-native temporal semantics.
22. As a maintainer, I want JSON payload columns stored as PostgreSQL `jsonb`, so that persisted structured data has native validation and query semantics.
23. As a maintainer, I want boolean state stored as PostgreSQL `boolean`, so that flags do not retain SQLite integer encoding.
24. As an API consumer, I want existing successful API responses to remain stable where naturally possible, so that a storage migration does not force unrelated client changes.
25. As an API consumer, I want any unavoidable contract change documented and tested, so that PostgreSQL return-type differences are explicit rather than accidental.
26. As a session user, I want session creation, lookup, refresh, revoke, expiry, and cleanup to work against PostgreSQL, so that authentication behavior survives the storage migration.
27. As a chat user, I want session, message, turn, retrieval snapshot, and bootstrap persistence to work against PostgreSQL, so that chat history and streaming recovery remain available.
28. As a workspace user, I want workspace card creation, ordering, source references, and ownership constraints to work against PostgreSQL, so that card behavior remains intact.
29. As a developer, I want migration and service tests to run against a real PostgreSQL instance, so that tests exercise actual constraints, JSON behavior, booleans, timestamps, transactions, and SQL dialect semantics.
30. As a maintainer, I want existing service-level behavioral tests adapted rather than replaced with implementation mocks, so that observable session, chat, card, auth, and retrieval behavior remains protected.
31. As a CI operator, I want a documented command to start the isolated test PostgreSQL service and provide `TEST_DATABASE_URL`, so that database tests are reproducible outside a developer workstation.
32. As a deployer, I want Web health checks to remain available after migration gating, so that Compose can report application readiness rather than only process existence.
33. As a maintainer, I want README and environment templates to describe PostgreSQL setup, so that new contributors do not follow obsolete SQLite commands or variables.
34. As a maintainer, I want the Docker image to contain migration assets without an implicit Web-entrypoint migration, so that migration ownership remains visible in Compose.
35. As an operator, I want the old SQLite file path and data volume removed from the active deployment configuration, so that the application cannot silently fall back to SQLite.
36. As an operator, I want a clean fresh deployment to be the supported cutover path, so that no ambiguous partial SQLite-to-PostgreSQL state is created.
37. As a maintainer, I want the migration smoke test to prove `database healthy → migrate succeeds → Web healthy`, so that the deployment dependency contract is observable.
38. As a maintainer, I want the production verification gate to include formatting, type checking, focused tests, and the repository verification command, so that the cross-cutting migration is not accepted on compilation alone.

## Implementation Decisions

- Replace the SQLite driver and Drizzle SQLite adapter with `pg` and the Drizzle Node PostgreSQL adapter. The database boundary becomes asynchronous and no longer exposes a SQLite handle.
- Change the database connection configuration from `DATABASE_PATH` to `DATABASE_URL`. Missing or malformed connection configuration must fail clearly rather than silently selecting SQLite.
- Convert every database caller, transaction, maintenance operation, and relevant test fixture from synchronous SQLite operations to asynchronous PostgreSQL operations. No compatibility shim, dual driver, dual write, or SQLite fallback is allowed.
- Model the final schema with PostgreSQL-native types: timestamps as `timestamptz`, structured payloads as `jsonb`, boolean flags as `boolean`, and numeric fields using PostgreSQL integer/real-compatible types appropriate to their existing domain ranges.
- Preserve table names, domain relationships, uniqueness, foreign-key cascade behavior, ownership constraints, ordering constraints, citation status validation, and existing service/API behavior unless a PostgreSQL native type makes a minimal change unavoidable.
- Generate and commit a new PostgreSQL baseline from the final eight business tables and their indexes/constraints. Replace the active SQLite migration directory and metadata rather than translating the unused SQLite history one migration at a time.
- Keep an application migration history table or Drizzle-managed migration metadata appropriate to the selected PostgreSQL migration runner. The runner must record applied migrations atomically and be safe to rerun.
- Implement the migration runner as a dedicated command/service. It must wait for the database to be reachable, execute migrations, emit a machine-readable success event, and exit non-zero on failure.
- Remove migration execution from the Web container entrypoint. The Docker image may include migration assets and the migration command, but Web startup itself must not mutate schema.
- Add a development Compose file that starts only PostgreSQL 18 with a development named volume and health check. Add an isolated test PostgreSQL service under a profile, using separate database credentials/volume or equivalent isolation and a separately documented connection URL.
- Change the complete Compose file to contain PostgreSQL, one-shot migrate, and Web. PostgreSQL uses `postgres:18`, a named `postgres-data` volume, internal networking, and no host port publication. Web keeps a configurable host application port and a health check. Web depends on successful migration completion, not merely container creation.
- Use local convenience defaults `SJTU_KNOWLEDGE_DB_USER=postgres`, `SJTU_KNOWLEDGE_DB_PASSWORD=postgres`, and `SJTU_KNOWLEDGE_DB_NAME=sjtu_knowledge`; allow environment overrides. The templates must state that these defaults are for local development only. Application session encryption and upstream provider secrets remain explicit configuration values.
- Update Docker build/runtime dependencies to remove SQLite native modules and add the PostgreSQL runtime dependency. Keep Node 26 and the existing multi-stage production build shape unless a migration command requires a narrowly scoped adjustment.
- Update package scripts, repository commands, environment templates, README, and deployment documentation to use PostgreSQL terminology and commands. Remove obsolete SQLite setup instructions and `DATABASE_PATH` references.
- Domain vocabulary: **应用数据库** means the PostgreSQL database used by Web; **开发数据库** and **测试数据库** are isolated PostgreSQL instances; **完整编排** means Web + migrate + application database; **开发编排** means development database only, with Web native; **baseline** means the final-schema starting point for a fresh PostgreSQL database; **clean cutover** means no historical SQLite import, dual write, or fallback.
- Deployment target is one machine and one Web replica. This specification does not claim high availability, automated backups, rolling upgrades, or zero-downtime schema changes.

## Testing Decisions

- The highest test seam is the real PostgreSQL application-database boundary. Tests should exercise public service behavior and database-visible outcomes, not Drizzle internals, connection-pool implementation, or handwritten SQL string shape.
- A dedicated test PostgreSQL service in the development Compose file is the default integration-test infrastructure. Tests must receive an explicit `TEST_DATABASE_URL` and must never connect to or clear the development database.
- Database schema tests must create a fresh database/schema, run the committed PostgreSQL baseline through the real migration runner, and verify table/column types, indexes, foreign keys, uniqueness, cascade behavior, check constraints, and rerun idempotence.
- Existing server, authentication, session, chat, retrieval, card, and maintenance tests are the prior art. Their observable scenarios should be retained and adapted to async PostgreSQL fixtures rather than replaced by SQLite-specific metadata assertions.
- Behavioral tests must cover authentication session lifecycle, OAuth transaction consume/expiry, bounded maintenance cleanup, chat session/message/turn persistence, retrieval snapshot JSON round trips, workspace-card ownership/order constraints, and transaction rollback behavior.
- Boundary tests must cover malformed/missing `DATABASE_URL`, database connection failure, migration failure, migration rerun, and Web startup gating on migration success.
- Compose smoke testing must launch the complete stack from an empty PostgreSQL volume and prove health ordering: PostgreSQL becomes healthy, migrate exits successfully, Web becomes healthy, and a basic HTTP request succeeds. A failing migration must prevent Web readiness.
- Tests must assert external behavior: returned domain values, persisted state, error classification, process exit status, readiness, and data constraints. Tests must not assert that a particular adapter method or private helper was called.
- Verification must include focused PostgreSQL tests, `pnpm typecheck`, `just fix`, and the repository's substantial verification command after implementation. Any unavailable Docker/PG environment must be reported as an unmet verification prerequisite, not hidden by SQLite fallback.

## Out of Scope

- Importing, transforming, validating, or automatically archiving existing SQLite data.
- Runtime dual-read, dual-write, rollback bridge, SQLite fallback, or compatibility aliases for `DATABASE_PATH`.
- PostgreSQL high availability, replication, automated backup/restore, TLS termination, external secret management, or zero-downtime upgrades.
- Multiple Web replicas, load balancing, distributed session coordination, or connection-pool tuning for horizontal scale.
- A Web-in-container development workflow; development Web remains native to the host.
- API redesign unrelated to unavoidable PostgreSQL native-type boundaries.
- New application features, UI changes, retrieval behavior changes, authentication policy changes, or domain model changes unrelated to persistence.
- Translating every historical SQLite migration into PostgreSQL migration steps.
- Replacing the existing test suite with unit tests that mock the database.

## Further Notes

- This is a destructive storage cutover for any deployment that still owns SQLite data. Operators must back up or archive the old SQLite file independently before switching.
- The default Compose database password is intentionally convenient, not production-safe. Production operators must override all database credentials and provide application secrets before exposing Web.
- The PostgreSQL baseline is the authoritative starting point for fresh environments. Future schema changes must be added as PostgreSQL migrations and must not reintroduce SQLite assumptions.
- The issue tracker label vocabulary currently contains no `ready-for-agent` label; publication must create or otherwise apply that required triage label before the issue is considered ready.
