# Stack: Drizzle ORM + PGlite (`drizzle-orm` + `@electric-sql/pglite`)

Use **Drizzle ORM** backed by embedded **PostgreSQL (PGlite)** as the data layer:

- Define relational tables with `pgTable` from `drizzle-orm/pg-core` (`src/schema.ts`), including foreign keys and relations.
- Instantiate an isolated in-memory Postgres instance inside `createBoard()` using `new PGlite()` from `@electric-sql/pglite` and wrap it with `drizzle(client, { schema })` from `drizzle-orm/pglite`.
- Run `CREATE TABLE` DDL on `client.exec(...)` inside `createBoard()` so each instance starts clean with zero external database or keys.
- Use Drizzle query builders (`select`, `insert`, `update`, `delete`, `eq`, `and`, etc.) for all data access and enforce workspace membership and role permissions cleanly.
