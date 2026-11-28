# apibench

An open-source, zero-cloud-key proof-of-concept benchmark comparing code
libraries on post-v1 maintainability, based on
[We Need a Benchmark for Code Maintainability](https://prompt2bot.com/blog/benchmarking-code-maintainability).

Website: **[apibench.uriv.me](https://apibench.uriv.me)**

## What it measures

Holding the model and agent harness constant, `apibench` runs the exact same
black-box specification across three in-process libraries with zero external
database accounts or keys:

1. **InstantDB** (`@instantdb/core` + `@uri/instantdb-mock` with CEL permission rules)
2. **Drizzle + PGlite** (`drizzle-orm` + embedded PostgreSQL WASM via `@electric-sql/pglite`)
3. **SQLite** (Node's built-in `node:sqlite`)

Each library is evaluated across three stages:

- **Stage 1: Construction (v1)**: build a multi-workspace task board with role
  permissions from scratch, verified against hidden `bench/tests/v1.test.ts`.
- **Stage 2a: Feature adding (v2)**: forked cleanly from v1 into a fresh session;
  adds a read-only `viewer` role, task comments, `@mentions`, unread counts, and
  cascade cleanup, verified against `v1.test.ts` + `v2.test.ts`.
- **Stage 2b: Bugfix**: forked cleanly from v1; injects two regressions (verified
  failing on `bugs.test.ts`), then tasks a fresh session with fixing them.

## Running cleanly in a container

To keep benchmark runs isolated from your host sessions and environment, build
and run the included `Dockerfile` (passing your model key only at runtime):

```bash
docker build -t apibench .

docker run --rm \
  -e GEMINI_API_KEY="$GEMINI_API_KEY" \
  -v "$(pwd)/site/public/data:/app/site/public/data" \
  apibench node bench/run.mjs --all --model google/gemini-4-neon
```

## Preview the static site

```bash
python3 -m http.server 4173 --directory site/public
```

Deploy to Cloudflare Workers (`apibench.uriv.me`) from `site/` with `wrangler deploy`.

## License

MIT
