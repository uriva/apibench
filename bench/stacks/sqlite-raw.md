# Stack: SQLite Raw SQL (`node:sqlite`)

Use Node's built-in **SQLite** (`DatabaseSync` from `node:sqlite`) with raw SQL.

## Quick Reference

```ts
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
```

- **Database lifecycle**: Inside `createTracker()`:
  - Instantiate an isolated in-memory database: `const db = new DatabaseSync(":memory:");`.
  - Immediately enable foreign key cascades: `db.exec("PRAGMA foreign_keys = ON;");`.
  - Execute `CREATE TABLE ...` DDL with explicit `FOREIGN KEY (...) REFERENCES ... ON DELETE CASCADE` and `UNIQUE(...)` constraints.
- **Queries & Mutations**:
  - Use parameterized prepared statements: `db.prepare("SELECT ... WHERE id = ?").get(id)`, `.all(...)`, and `.run(...)`.
  - Wrap multi-step mutations in explicit transactions (`BEGIN` / `COMMIT` / `ROLLBACK`) so failed checks leave zero partial state.
  - SQLite supports `WITH RECURSIVE` CTEs (useful for graph/DAG traversals), `INSERT OR IGNORE`, `LEFT JOIN`, and `COUNT(*) FILTER (WHERE ...)` / `SUM(CASE WHEN ... THEN 1 ELSE 0 END)`.
  - Enforce organization membership, role hierarchy, cross-project integrity, and `internalNotes` field-level redaction cleanly in dedicated helper functions.
- **Note**: `node:sqlite` runs synchronously; wrap methods as `async` to satisfy the `Promise<...>` `Tracker` interface, and keep zero shared module-level state between `createTracker()` calls.
