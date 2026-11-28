# Stack: Drizzle ORM + PGlite (`drizzle-orm` + `@electric-sql/pglite`)

Use **Drizzle ORM** backed by embedded **PostgreSQL (PGlite)** as the data layer.

## Quick Reference

```ts
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { pgTable, text, integer, boolean, primaryKey, uniqueIndex } from "drizzle-orm/pg-core";
import { eq, and, inArray, asc, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
```

- **Schema (`src/schema.ts`)**: Define relational tables with `pgTable(...)`, foreign keys with `.references(() => parent.id, { onDelete: "cascade" })`, composite keys (`primaryKey({ columns: [...] })`), and unique indexes (`uniqueIndex(...)`).
- **Database lifecycle**: Inside `createTracker()`:
  - Create an isolated in-memory Postgres instance via `const client = new PGlite();`.
  - Run `await client.exec(\`CREATE TABLE ...\`)` DDL matching `src/schema.ts` (including `ON DELETE CASCADE` foreign keys and `UNIQUE` constraints).
  - Wrap with `const db = drizzle(client, { schema });`.
- **Queries & Mutations**:
  - Use Drizzle query builders (`db.select().from(...)`, `db.insert(...).values(...).returning()`, `db.update(...).set(...).where(...)`, `db.delete(...).where(...)`, `db.transaction(async (tx) => { ... })`).
  - Use `eq`, `and`, `inArray`, `asc`, `desc`, `sql` from `drizzle-orm` for parameterized filters, joins, and rollups.
  - Enforce organization membership, role hierarchy, cross-project integrity, and `internalNotes` field-level redaction cleanly in a dedicated authorization/data boundary module or helpers.
- **Note**: Keep all queries strictly parameterized and avoid shared module-level DB instances so each `createTracker()` call is fully isolated.
