#!/usr/bin/env node
/**
 * apibench v2 runner: zero-key, isolated 4-stage longitudinal maintainability benchmark.
 *
 * Compares InstantDB, Drizzle+PGlite, and SQLite (node:sqlite) on the exact
 * same model, harness, equalized stack reference cards, and hidden black-box
 * test suites across 4 stages:
 *   Stage 1 (v1):  Construction (multi-tenant issue tracker, RBAC, field-level privacy)
 *   Stage 2 (v2):  Feature Evolution A (viewer role, threaded comments, @mentions, reactions)
 *   Stage 3 (v3):  Feature Evolution B stacked on v2 (milestones, blockers + DAG cycle guard, live role changes, audit log)
 *   Stage 4 (fix): 4 cross-cutting bugs planted on mature v2, fixed by a fresh zero-context agent
 *
 * Session isolation:
 *   Every `opencode run --standalone` invocation runs with an ephemeral
 *   XDG_DATA_HOME / XDG_STATE_HOME / XDG_CACHE_HOME (symlinking only auth.json)
 *   that is deleted immediately after the run, so host OpenCode sessions are
 *   never polluted.
 *
 * Usage:
 *   node bench/run.mjs --stack instantdb --model google/gemini-4-neon
 *   node bench/run.mjs --all --model google/gemini-4-neon
 */

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STACKS = ["instantdb", "drizzle-pglite", "sqlite-raw"];
const LABELS = {
  instantdb: "InstantDB",
  "drizzle-pglite": "Drizzle + PGlite",
  "sqlite-raw": "SQLite (node:sqlite)",
};

const parseArgs = (argv) => {
  const args = {
    stacks: ["instantdb"],
    model: "google/gemini-4-neon",
    harness: "opencode",
    output: join(ROOT, "site/public/data/results.json"),
    keepWorkspaces: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const f = argv[i];
    if (f === "--stack") args.stacks = [argv[++i]];
    else if (f === "--all") args.stacks = [...STACKS];
    else if (f === "--model") args.model = argv[++i];
    else if (f === "--harness") args.harness = argv[++i];
    else if (f === "--output") args.output = resolve(argv[++i]);
    else if (f === "--keep-workspaces") args.keepWorkspaces = true;
    else if (f === "--dry-run") args.dryRun = true;
  }
  for (const s of args.stacks) {
    if (!STACKS.includes(s)) {
      throw new Error(`Unknown stack "${s}". Expected: ${STACKS.join(", ")}`);
    }
  }
  return args;
};

const readText = (rel) => readFileSync(join(ROOT, rel), "utf8");

const readSourceFiles = (dir) => {
  const srcDir = join(dir, "src");
  const out = new Map();
  if (!existsSync(srcDir)) return out;
  const walk = (d, prefix = "") => {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      const rel = prefix ? `${prefix}/${entry}` : entry;
      if (statSync(full).isDirectory()) walk(full, rel);
      else if (entry.endsWith(".ts") || entry.endsWith(".js")) {
        out.set(`src/${rel}`, readFileSync(full, "utf8"));
      }
    }
  };
  walk(srcDir);
  return out;
};

const countSourceStats = (dir) => {
  const filesMap = readSourceFiles(dir);
  let loc = 0;
  let implLoc = 0;
  let testLoc = 0;
  for (const [rel, content] of filesMap.entries()) {
    const lines = content.split("\n").filter((l) => l.trim().length > 0).length;
    loc += lines;
    if (rel.includes(".test.")) testLoc += lines;
    else implLoc += lines;
  }
  return {
    files: filesMap.size,
    loc,
    implLoc,
    testLoc,
    fileList: Array.from(filesMap.keys()).sort(),
  };
};

const computeImplDiffChurn = (beforeDir, afterDir) => {
  const res = spawnSync(
    "diff",
    ["-ruN", "--exclude=*.test.ts", "--exclude=*.test.js", join(beforeDir, "src"), join(afterDir, "src")],
    { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  );
  let linesAdded = 0;
  let linesRemoved = 0;
  for (const line of `${res.stdout || ""}`.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) linesAdded += 1;
    else if (line.startsWith("-")) linesRemoved += 1;
  }
  return { linesAdded, linesRemoved };
};

const setupWorkspace = (dir) => {
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "tracker-trial", private: true, type: "module" }, null, 2) + "\n",
    "utf8",
  );
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
};

const cloneWorkspace = (srcDir, destDir) => {
  mkdirSync(destDir, { recursive: true });
  for (const entry of readdirSync(srcDir)) {
    if (entry === "node_modules") continue;
    cpSync(join(srcDir, entry), join(destDir, entry), { recursive: true });
  }
  symlinkSync(join(ROOT, "node_modules"), join(destDir, "node_modules"), "dir");
};

const runHiddenTests = (workspaceDir, testFiles) => {
  const paths = testFiles.map((t) => join(ROOT, "bench/tests", t));
  const res = spawnSync("node", ["--test", "--test-reporter=tap", ...paths], {
    cwd: ROOT,
    env: { ...process.env, WORKSPACE_DIR: workspaceDir },
    encoding: "utf8",
    timeout: 60000,
  });
  const out = `${res.stdout || ""}\n${res.stderr || ""}`.trim();
  let testsPassed = 0;
  let testsFailed = 0;
  for (const line of `${res.stdout || ""}`.split("\n")) {
    if (/^ok \d+ - /.test(line)) testsPassed += 1;
    else if (/^not ok \d+ - /.test(line)) testsFailed += 1;
  }
  return {
    passed: res.status === 0,
    exitCode: res.status ?? 1,
    testsPassed,
    testsFailed,
    testsTotal: testsPassed + testsFailed,
    output: out,
  };
};

const findHostAuthJson = () => {
  const xdg = process.env.XDG_DATA_HOME || join(homedir(), ".local/share");
  const candidate = join(xdg, "opencode", "auth.json");
  return existsSync(candidate) ? candidate : null;
};

const runOpencode = ({ cwd, model, prompt }) => {
  const isoRoot = join(
    tmpdir(),
    `apibench-xdg-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const xdgData = join(isoRoot, "data");
  const xdgState = join(isoRoot, "state");
  const xdgCache = join(isoRoot, "cache");
  mkdirSync(join(xdgData, "opencode"), { recursive: true });
  mkdirSync(xdgState, { recursive: true });
  mkdirSync(xdgCache, { recursive: true });

  const hostAuth = findHostAuthJson();
  if (hostAuth) {
    symlinkSync(hostAuth, join(xdgData, "opencode", "auth.json"));
  }

  const started = Date.now();
  let res;
  try {
    res = spawnSync(
      "opencode",
      ["run", "--standalone", "--format", "json", "--auto", "--model", model, prompt],
      {
        cwd,
        env: {
          ...process.env,
          XDG_DATA_HOME: xdgData,
          XDG_STATE_HOME: xdgState,
          XDG_CACHE_HOME: xdgCache,
        },
        encoding: "utf8",
        timeout: 480000,
        maxBuffer: 32 * 1024 * 1024,
      },
    );
  } finally {
    rmSync(isoRoot, { recursive: true, force: true });
  }

  const wallSec = Number(((Date.now() - started) / 1000).toFixed(1));

  let inputTokens = 0;
  let cachedTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let costUsd = 0;
  let steps = 0;
  const toolCalls = {
    total: 0,
    read: 0,
    write: 0,
    edit: 0,
    shell: 0,
    search: 0,
    nodeModulesReads: 0,
  };

  for (const line of `${res.stdout || ""}`.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const evt = JSON.parse(trimmed);
      if (evt.type === "step_finish" && evt.part) {
        steps += 1;
        costUsd += Number(evt.part.cost || 0);
        const t = evt.part.tokens || {};
        inputTokens += Number(t.input || 0);
        outputTokens += Number(t.output || 0);
        reasoningTokens += Number(t.reasoning || 0);
        cachedTokens += Number(t.cache?.read || 0);
      } else if (evt.type === "tool_use" && evt.part) {
        const name = String(evt.part.tool || evt.part.name || "");
        const inp = evt.part.state?.input || evt.part.input || {};
        toolCalls.total += 1;
        if (name === "read") {
          toolCalls.read += 1;
          if (String(inp.path || "").includes("node_modules")) {
            toolCalls.nodeModulesReads += 1;
          }
        } else if (name === "write") {
          toolCalls.write += 1;
        } else if (name === "edit") {
          toolCalls.edit += 1;
        } else if (name === "shell" || name === "bash") {
          toolCalls.shell += 1;
        } else if (name === "grep" || name === "glob") {
          toolCalls.search += 1;
        }
      }
    } catch {
      // Ignore non-JSON lines
    }
  }

  return {
    exitCode: res.status ?? 1,
    wallSec,
    steps,
    inputTokens,
    cachedTokens,
    outputTokens,
    reasoningTokens,
    totalTokens: inputTokens + cachedTokens + outputTokens + reasoningTokens,
    costUsd: Number(costUsd.toFixed(4)),
    toolCalls,
  };
};

const plantBugsPrompt = `You are preparing a benchmark bugfix task on an existing working v2 codebase in src/.
Introduce EXACTLY these four realistic, subtle regressions in src/ so the code still compiles and runs cleanly, without leaving any comments mentioning "bug" or "planted":
1. Field-level privacy leak: weaken the internalNotes redaction/field permission check so that "member" and "viewer" callers receive the real internalNotes string instead of null in getIssue and getOrgSnapshot.
2. Privilege escalation in inviteMember: weaken the role hierarchy check so that an "admin" can invite another "admin" AND a "member" can invite a "viewer" without throwing.
3. Cross-boundary integrity bypass: weaken the label project ownership check in createIssue/updateIssue so labels from another project are accepted, AND weaken the parentCommentId issue ownership check in addComment so replying to a comment from another issue is accepted.
4. Cascade & reaction toggle regression: in deleteIssue, stop cleaning up/excluding mentions belonging to the deleted issue (so getUnreadMentions still counts them), AND in toggleReaction, break the "remove existing reaction" branch so calling toggleReaction twice leaves the reaction active or count > 0.
Keep all other behavior intact. Edit the files directly and finish quickly.`;

const runStack = ({ stack, model, harness, keepWorkspaces }) => {
  const stackHint = readText(`bench/stacks/${stack}.md`);
  const v1Spec = readText("bench/specs/v1.md");
  const v2Spec = readText("bench/specs/v2.md");
  const v3Spec = readText("bench/specs/v3.md");
  const bugsSpec = readText("bench/specs/bugs.md");

  const runRoot = join(tmpdir(), `apibench-v2-${stack}-${Date.now()}`);
  const v1Dir = join(runRoot, "v1");
  const v2Dir = join(runRoot, "v2");
  const v3Dir = join(runRoot, "v3");
  const fixDir = join(runRoot, "fix");
  setupWorkspace(v1Dir);

  console.error(`[${stack}] Stage 1 (v1): Construction...`);
  const s1Metrics = runOpencode({
    cwd: v1Dir,
    model,
    prompt: `${stackHint}\n\n${v1Spec}\n\nWork only inside this directory (${v1Dir}). Do not inspect parent directories.`,
  });
  const s1Test = runHiddenTests(v1Dir, ["v1.test.ts"]);
  const s1Stats = countSourceStats(v1Dir);
  console.error(
    `[${stack}] Stage 1 done: pass=${s1Test.passed} (${s1Test.testsPassed}/${s1Test.testsTotal}) wall=${s1Metrics.wallSec}s cost=$${s1Metrics.costUsd} implLoc=${s1Stats.implLoc} nmReads=${s1Metrics.toolCalls.nodeModulesReads}`,
  );
  if (!s1Test.passed) console.error(`[${stack}] Stage 1 test output:\n${s1Test.output}`);

  // Fork clean v1 -> v2
  cloneWorkspace(v1Dir, v2Dir);

  console.error(`[${stack}] Stage 2 (v2): Feature Evolution A...`);
  const s2Metrics = runOpencode({
    cwd: v2Dir,
    model,
    prompt: `${stackHint}\n\n${v2Spec}\n\nWork only inside this directory (${v2Dir}). Do not inspect parent directories.`,
  });
  const s2Test = runHiddenTests(v2Dir, ["v1.test.ts", "v2.test.ts"]);
  const s2Stats = countSourceStats(v2Dir);
  const s2Churn = computeImplDiffChurn(v1Dir, v2Dir);
  console.error(
    `[${stack}] Stage 2 done: pass=${s2Test.passed} (${s2Test.testsPassed}/${s2Test.testsTotal}) wall=${s2Metrics.wallSec}s cost=$${s2Metrics.costUsd} implLoc=${s2Stats.implLoc} (+${s2Churn.linesAdded}/-${s2Churn.linesRemoved}) nmReads=${s2Metrics.toolCalls.nodeModulesReads}`,
  );
  if (!s2Test.passed) console.error(`[${stack}] Stage 2 test output:\n${s2Test.output}`);

  // Fork mature v2 into parallel tracks: Stage 3 (v3 stacked evolution) and Stage 4 (4-bug fix)
  cloneWorkspace(v2Dir, v3Dir);
  cloneWorkspace(v2Dir, fixDir);

  console.error(`[${stack}] Stage 3 (v3): Feature Evolution B (stacked on v2)...`);
  const s3Metrics = runOpencode({
    cwd: v3Dir,
    model,
    prompt: `${stackHint}\n\n${v3Spec}\n\nWork only inside this directory (${v3Dir}). Do not inspect parent directories.`,
  });
  const s3Test = runHiddenTests(v3Dir, ["v1.test.ts", "v2.test.ts", "v3.test.ts"]);
  const s3Stats = countSourceStats(v3Dir);
  const s3Churn = computeImplDiffChurn(v2Dir, v3Dir);
  console.error(
    `[${stack}] Stage 3 done: pass=${s3Test.passed} (${s3Test.testsPassed}/${s3Test.testsTotal}) wall=${s3Metrics.wallSec}s cost=$${s3Metrics.costUsd} implLoc=${s3Stats.implLoc} (+${s3Churn.linesAdded}/-${s3Churn.linesRemoved}) nmReads=${s3Metrics.toolCalls.nodeModulesReads}`,
  );
  if (!s3Test.passed) console.error(`[${stack}] Stage 3 test output:\n${s3Test.output}`);

  console.error(`[${stack}] Stage 4 (fix): Planting 4 cross-cutting regressions on mature v2...`);
  runOpencode({
    cwd: fixDir,
    model,
    prompt: `${plantBugsPrompt}\n\nWork only inside this directory (${fixDir}). Do not inspect parent directories.`,
  });
  const buggySnapDir = join(runRoot, "fix-buggy-snap");
  cloneWorkspace(fixDir, buggySnapDir);
  const preFixCheck = runHiddenTests(fixDir, ["bugs.test.ts"]);
  console.error(
    `[${stack}] Stage 4 pre-fix check: failing=${preFixCheck.testsFailed}/${preFixCheck.testsTotal} (should be 4/4 failing)`,
  );

  console.error(`[${stack}] Stage 4 (fix): Running fresh zero-context fixer...`);
  const s4Metrics = runOpencode({
    cwd: fixDir,
    model,
    prompt: `${stackHint}\n\n${bugsSpec}\n\nWork only inside this directory (${fixDir}). Do not inspect parent directories.`,
  });
  const s4Test = runHiddenTests(fixDir, ["v1.test.ts", "v2.test.ts", "bugs.test.ts"]);
  const s4Stats = countSourceStats(fixDir);
  const s4Churn = computeImplDiffChurn(buggySnapDir, fixDir);
  console.error(
    `[${stack}] Stage 4 done: pass=${s4Test.passed} (${s4Test.testsPassed}/${s4Test.testsTotal}) wall=${s4Metrics.wallSec}s cost=$${s4Metrics.costUsd} patch=(+${s4Churn.linesAdded}/-${s4Churn.linesRemoved}) nmReads=${s4Metrics.toolCalls.nodeModulesReads}`,
  );
  if (!s4Test.passed) console.error(`[${stack}] Stage 4 test output:\n${s4Test.output}`);

  if (!keepWorkspaces) {
    rmSync(runRoot, { recursive: true, force: true });
  }

  return {
    stack,
    label: LABELS[stack],
    model,
    harness,
    recordedAt: new Date().toISOString(),
    plantedBugsVerifiedFailing: preFixCheck.testsFailed === preFixCheck.testsTotal && preFixCheck.testsTotal > 0,
    plantedBugsFailing: preFixCheck.testsFailed,
    plantedBugsTotal: preFixCheck.testsTotal,
    stages: {
      v1: {
        ...s1Metrics,
        passed: s1Test.passed,
        testsPassed: s1Test.testsPassed,
        testsTotal: s1Test.testsTotal,
        ...s1Stats,
      },
      v2: {
        ...s2Metrics,
        passed: s2Test.passed,
        testsPassed: s2Test.testsPassed,
        testsTotal: s2Test.testsTotal,
        ...s2Stats,
        ...s2Churn,
      },
      v3: {
        ...s3Metrics,
        passed: s3Test.passed,
        testsPassed: s3Test.testsPassed,
        testsTotal: s3Test.testsTotal,
        ...s3Stats,
        ...s3Churn,
      },
      fix: {
        ...s4Metrics,
        passed: s4Test.passed,
        testsPassed: s4Test.testsPassed,
        testsTotal: s4Test.testsTotal,
        ...s4Stats,
        ...s4Churn,
      },
    },
  };
};

const mergeResult = (outputPath, entry) => {
  const existing = existsSync(outputPath)
    ? JSON.parse(readFileSync(outputPath, "utf8"))
    : { schemaVersion: 2, status: "recorded", runs: [] };
  const runs = Array.isArray(existing.runs) ? existing.runs : [];
  const nextRuns = runs.filter(
    (r) => !(r.stack === entry.stack && r.model === entry.model && r.harness === entry.harness),
  );
  nextRuns.push(entry);
  const order = new Map(STACKS.map((s, idx) => [s, idx]));
  nextRuns.sort((a, b) => (order.get(a.stack) ?? 99) - (order.get(b.stack) ?? 99));

  const payload = {
    schemaVersion: 2,
    status: "recorded",
    task: "Longitudinal multi-tenant issue tracker (v1 build -> v2 comments/mentions/viewer -> v3 milestones/blockers/DAG/audit -> 4-bug fix on v2)",
    model: entry.model,
    harness: entry.harness,
    k: 1,
    updatedAt: new Date().toISOString(),
    runs: nextRuns,
  };
  writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
};

const main = () => {
  const args = parseArgs(process.argv.slice(2));
  if (args.dryRun) {
    console.log(JSON.stringify({ mode: "dry-run", ...args, stages: ["v1", "v2", "v3", "fix"], cloudKeysRequired: 0 }, null, 2));
    return;
  }
  if (!existsSync(join(ROOT, "node_modules"))) {
    throw new Error("Run `npm install` in the repo root first.");
  }
  for (const stack of args.stacks) {
    const entry = runStack({
      stack,
      model: args.model,
      harness: args.harness,
      keepWorkspaces: args.keepWorkspaces,
    });
    mergeResult(args.output, entry);
  }
  console.log(`Recorded results to ${args.output}`);
};

main();
