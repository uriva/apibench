# Stack: InstantDB (`@instantdb/core` + `@uri/instantdb-mock`)

Use **InstantDB** as the data and permission layer:

- Define the graph schema with `i.schema(...)` from `@instantdb/core` (`src/instant.schema.ts`), including entities and links.
- Define declarative CEL permission rules (`src/instant.perms.ts`) enforcing workspace membership and roles.
- Instantiate the in-memory permissioned database with `createPermissionedMockDb(schema, rules)` from `@uri/instantdb-mock`.
- Use `db.signUpWithEmail({ email })` for users and `db.asUser(user)` (`client.query(...)`, `client.transact(...)`, `client.tx`) for user-scoped reads and writes so permission rules are genuinely exercised. Use `id()` from `@instantdb/core` for entity IDs.
- Note: in `@uri/instantdb-mock`, `createPermissionedMockDb(schema, rules)` supports `db.signUpWithEmail({ email })`, `db.asUser(user).query(...)`, `db.asUser(user).transact(...)`, and `db.admin`.
