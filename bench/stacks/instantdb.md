# Stack: InstantDB (`@instantdb/core` + `@uri/instantdb-mock`)

Use **InstantDB** as the data, graph-query, and declarative permission layer.

## Quick Reference

```ts
import { i, id } from "@instantdb/core";
import { createPermissionedMockDb, type RulesLike } from "@uri/instantdb-mock";
```

- **Schema (`src/instant.schema.ts`)**: Define entities with `i.schema({ entities: { $users: i.entity({ email: i.string().unique().indexed() }), ... }, links: { ... } })`. Every link defines `forward: { on, has: "one" | "many", label }` and `reverse: { on, has: "one" | "many", label }`.
- **Permissions (`src/instant.perms.ts`)**: Export a `rules: RulesLike` object with per-entity `bind`, `allow` (`view`, `create`, `update`, `delete`, `link`, `unlink`), and `fields` (field-level masking!).
  - CEL variables: `auth.id`, `auth.email`, `data.<attr>`, `newData.<attr>`, `linkedData.<attr>`, `ruleParams.<key>`, `request.modifiedFields`.
  - Graph traversal in CEL: `data.ref("linkLabel.nestedLabel.attr")` (returns array) and `auth.ref("$user.linkLabel.attr")` (must start with `"$user."`!).
  - Supported CEL ops: `&&`, `||`, `!`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `in`, `size(...)`, `.exists(x, expr)`, `.all(x, expr)`, `.filter(x, expr)`.
  - **Field-level masking**: `fields: { internalNotes: "isAdminOrOwner" }` automatically omits `internalNotes` from `client.query(...)` results whenever the rule evaluates to `false` (normalize missing to `null`).
  - Note on `tx`: `client.transact(...)` stages all ops in a single batch and rolls back atomically if any permission check fails. Delete checks run BEFORE delete removes links; create/update/link checks run against staged state.
- **Database lifecycle**: Instantiate `const db = createPermissionedMockDb(schema, rules)` inside `createTracker()`.
  - `await db.signUpWithEmail({ email })` -> returns `{ user: { id, email }, created }`.
  - `const client = db.asUser(user)` -> permission-enforced client with `client.query(...)`, `client.transact(...)`, `client.tx`.
  - `db.admin` -> unrestricted admin client (`db.admin.query`, `db.admin.transact`, `db.admin.tx`) for internal lookups if needed, while enforcing user-scoped reads, writes, and field masking through `db.asUser(user)` and `instant.perms.ts`.
  - Query options: `$: { where: { ... }, order: { field: "asc" | "desc" }, limit }`, nested relations `{ projects: { issues: { labels: {}, assignee: {} } } }`, `where` supports dot-notation across links and `$in`, `$ne`, `$gt`, `$lt`, `$isNull`, `and`, `or`.
  - `tx`: `client.tx.issues[issueId].update({ ... }).link({ project: projectId })`, `.unlink({ labels: oldId })`, `.delete()`.
