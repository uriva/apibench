# Stack: SQLite Raw SQL (`node:sqlite`)

Use Node's built-in **SQLite** (`DatabaseSync` from `node:sqlite`) with raw SQL:

- Instantiate an isolated in-memory database inside `createBoard()` using `new DatabaseSync(":memory:")` with `PRAGMA foreign_keys = ON`.
- Define relational tables and foreign keys with SQL DDL inside `createBoard()`.
- Use parameterized prepared statements (`db.prepare(...)`) for all queries and mutations, enforcing workspace membership and role permissions cleanly.
