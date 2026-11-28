# apibench

An open-source, zero-cloud-key **longitudinal maintainability benchmark**
comparing data libraries after v1, inspired by
[We Need a Benchmark for Code Maintainability](https://prompt2bot.com/blog/benchmarking-code-maintainability).

Live report: **[apibench.uriv.me](https://apibench.uriv.me)**

## Methodology

Holding the model (`google/gemini-4-neon`), agent harness (`opencode`), hidden
black-box tests, and stack quick-reference budget constant, `apibench` tests
three in-process libraries with **zero external cloud accounts or API keys**:

1. **InstantDB** (`@instantdb/core` + `@uri/instantdb-mock` with declarative CEL `allow` and `fields` rules)
2. **Drizzle + PGlite** (`drizzle-orm` + embedded PostgreSQL WASM via `@electric-sql/pglite`)
3. **SQLite** (Node 22+ built-in `node:sqlite`)

### Equalized Stack Reference Cards
Each library receives a concise ~25-line API reference card in `bench/stacks/`
covering imports, schema/query idioms, transactions, and permission/redaction
patterns. This mitigates training-data asymmetry (where models already know
SQLite/Drizzle cold while inspecting `node_modules` for newer packages) and the
runner records `node_modules` reads explicitly as a forensic metric.

### Four Longitudinal Stages (Fresh Zero-Context Sessions)

Every stage executes in a clean fresh agent session (`opencode run --standalone`)
graded strictly by hidden black-box `node --test` suites in `bench/tests/` that
import only `createTracker()` from `src/tracker.ts`:

```text
Stage 1 (v1: Construction)           -> hidden v1.test.ts (6 tests)
   │
   └─ clean fork ──► Stage 2 (v2: Feature Evolution A) -> v1 + v2 tests (10 tests)
                        │
                        ├─ clean fork ──► Stage 3 (v3: Feature Evolution B stacked on v2)
                        │                 -> v1 + v2 + v3 tests (14 tests)
                        │
                        └─ clean fork ──► Stage 4 (4-Bug Cross-Cutting Fix on mature v2)
                                          -> plant 4 bugs, verify 4/4 FAIL bugs.test.ts
                                          -> fresh zero-context fixer
                                          -> v1 + v2 + bugs tests (14 tests)
```

- **Stage 1 (`v1`)**: Multi-tenant issue tracker (`createTracker()`) with
  idempotent `signUp`, `owner > admin > member` invite hierarchy, per-org unique
  project keys, project-scoped labels, cross-project/cross-org integrity checks,
  deep nested `getOrgSnapshot` rollups, and field-level privacy (`internalNotes`
  visible only to `owner` and `admin`, redacted to `null` for `member`).
- **Stage 2 (`v2` on `v1`)**: Read-only `viewer` role across every mutation and
  field boundary, threaded comments rejecting cross-issue `parentCommentId`,
  deduplicated `@email` mentions with unread inbox counters and cascade cleanup
  on `deleteIssue`, plus idempotent `toggleReaction`.
- **Stage 3 (`v3` stacked on `v2`)**: Project-scoped milestones with live
  `done / total` rollups, issue blockers with transitive DAG cycle detection
  (rejecting 2- and 3-node cycles) and a closing guard (`{ force: true }`
  restricted to `owner`/`admin`), live `updateMemberRole` / `removeMember` with
  last-owner protection and instant permission revocation, and a scoped
  `listActivity` audit log.
- **Stage 4 (`fix` forked from mature `v2`)**: Injects 4 cross-cutting
  regressions into the passing v2 codebase (field-level `internalNotes` leak,
  invite privilege escalation, cross-project label & cross-issue reply bypass,
  stale unread mentions + broken reaction toggle), verifies **4/4 fail**
  `bench/tests/bugs.test.ts`, then gives a fresh session only the symptom report.

### Zero Host Session Pollution & Isolation

`bench/run.mjs` spawns every `opencode run --standalone` inside an ephemeral
temporary `XDG_DATA_HOME`, `XDG_STATE_HOME`, and `XDG_CACHE_HOME` directory
(symlinking only `auth.json` read-only) and removes it immediately on exit. Host
OpenCode session databases are never written to. A standalone `Dockerfile` is
also included for fully containerized runs.

## Recorded Results (`google/gemini-4-neon` · `opencode` · `k=1`)

All three libraries passed **44/44** hidden test assertions (**132/132** total)
and had **4/4** planted bugs verified failing before Stage 4.

### Cost, Latency, and Tokens by Stage

| Library | v1 Build | v2 Feat A | v3 Feat B | 4-Bug Fix | Total Cost | Total Wall | Total Tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **SQLite (`node:sqlite`)** | `$0.53` · `224s` | `$0.66` · `214s` | `$0.85` · `293s` | `$0.34` · `91s` | **`$2.38` (`1.00x`)** | **`821s`** | `2.15M` |
| **Drizzle + PGlite** | `$0.54` · `203s` | `$0.81` · `403s` | `$1.19` · `394s` | `$0.37` · `117s` | **`$2.91` (`1.22x`)** | **`1,117s`** | `2.82M` |
| **InstantDB** | `$1.12` · `375s` | `$1.07` · `430s` | `$1.59` · `480s` | `$0.43` · `116s` | **`$4.22` (`1.77x`)** | **`1,401s`** | `3.57M` |

### Forensic Breakdown (Code Growth, Churn, Tool Calls, Discovery Tax)

| Library | Impl LoC (`v1 -> v2 -> v3`) | Agent Test LoC (v3) | `v2+v3` Impl Churn | Fix Patch | Total Tool Calls | `node_modules` Reads | Hidden Tests |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **SQLite (`node:sqlite`)** | `761 -> 1,076 -> 1,573` | `0` | `+897 / -16` | `+17 / -5` | `77` | `1` | `44/44` |
| **Drizzle + PGlite** | `863 -> 1,252 -> 1,919` | `0` | `+1,193 / -15` | `+40 / -12` | `92` | `0` | `44/44` |
| **InstantDB** | **`713`** `-> 1,170 -> 1,826` | `1,138` | `+1,231 / -29` | `+20 / -11` | `97` | `24` | `44/44` |

### Key Takeaways

1. **Post-v1 maintenance dominates total cost on every library**: `v2 + v3 + fix`
   accounted for **78%** of SQLite's cost, **81%** of Drizzle's cost, and
   **73%** of InstantDB's cost.
2. **InstantDB wrote the most compact v1 codebase (`713` impl LoC)** thanks to
   declarative CEL `fields` redaction and nested graph queries, and **narrowed
   its overall gap from `2.20x` (PoC v1) to `1.77x`**.
3. **Once unfamiliarity vanished in Stage 4 (`0` `node_modules` reads), all
   three converged**: InstantDB fixed all 4 cross-cutting bugs in `116s` / `20`
   tool calls / `+20/-11` lines (matching SQLite's tool count, slightly faster
   than Drizzle's `117s`, and half Drizzle's `+40/-12` patch size).
4. **Why InstantDB still cost more on `v1-v3`**: Telemetry isolated two exact
   drivers: (a) **24 `node_modules` reads** across `v1-v3` double-checking exact
   `@uri/instantdb-mock` CEL edge cases (vs `0` Drizzle, `1` SQLite), and (b)
   the agent created and maintained `src/tracker.test.ts` (`376 -> 694 -> 1,138`
   LoC) across every stage, whereas SQLite and Drizzle verified via ephemeral
   inline scripts (`0` test LoC).
5. **SQLite vs Drizzle + PGlite**: Keeping schema and queries in 2 files
   (`src/schema.ts`, `src/tracker.ts`) with raw SQL made SQLite `1.22x` cheaper
   than Drizzle's 4-file architecture (`types.ts`, `schema.ts`, `authz.ts`,
   `tracker.ts`) where every schema evolution required updating both `pgTable`
   definitions and Postgres `CREATE TABLE` DDL.
6. **Scope caveat**: This is a `k=1` headless backend benchmark. It exercises
   nested queries, RBAC, field masking, DAG invariants, and rollups, but does
   not measure real-time WebSocket multi-client sync or optimistic UI caches
   where InstantDB eliminates client-side plumbing.

## Reproducing Locally or in Docker

```bash
# Local run (zero host OpenCode session pollution via ephemeral XDG_DATA_HOME)
npm install
node bench/run.mjs --all --model google/gemini-4-neon

# Or containerized via Docker (zero cloud DB keys)
docker build -t apibench .
docker run --rm \
  -e GEMINI_API_KEY="$GEMINI_API_KEY" \
  -v "$(pwd)/site/public/data:/app/site/public/data" \
  apibench node bench/run.mjs --all --model google/gemini-4-neon
```

## Preview & Deploy the Static Site

```bash
python3 -m http.server 4173 --directory site/public
cd site && npx wrangler deploy
```

## License

MIT
