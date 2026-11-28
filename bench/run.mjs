#!/usr/bin/env node
/**
 * apibench runner: zero-key, in-process maintainability benchmark.
 *
 * Compares InstantDB, Drizzle+PGlite, and SQLite (node:sqlite) on the exact
 * same model, harness, and black-box tests across:
 *   Stage 1:  Construction (v1)
 *   Stage 2a: Feature adding (v2 Augment, forked cleanly from v1)
 *   Stage 2b: Bugfix (2 planted bugs, forked cleanly from v1)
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
import { tmpdir } from "node:os";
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

const countSourceStats = (dir) => {
  const srcDir = join(dir, "src");
  if (!existsSync(srcDir)) return { files: 0, loc: 0, implLoc: 0, fileList: [] };
  const fileList = [];
  let loc = 0;
  let implLoc = 0;
  const walk = (d, prefix = "") => {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      const rel = prefix ? `${prefix}/${entry}` : entry;
      if (statSync(full).isDirectory()) walk(full, rel);
      else if (entry.endsWith(".ts") || entry.endsWith(".js")) {
        fileList.push(`src/${rel}`);
        const lines = readFileSync(full, "utf8")
          .split("\n")
          .filter((l) => l.trim().length > 0);
        loc += lines.length;
        if (!entry.includes(".test.")) implLoc += lines.length;
      }
    }
  };
  walk(srcDir);
  return { files: fileList.length, loc, implLoc, fileList: fileList.sort() };
};

const setupWorkspace = (dir) => {
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "relay-trial", private: true, type: "module" }, null, 2) + "\n",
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
  const res = spawnSync("node", ["--test", ...paths], {
    cwd: ROOT,
    env: { ...process.env, WORKSPACE_DIR: workspaceDir },
    encoding: "utf8",
    timeout: 60000,
  });
  return {
    passed: res.status === 0,
    exitCode: res.status ?? 1,
    output: `${res.stdout || ""}\n${res.stderr || ""}`.trim(),
  };
};

const runOpencode = ({ cwd, model, prompt }) => {
  const started = Date.now();
  const res = spawnSync(
    "opencode",
    ["run", "--standalone", "--format", "json", "--archived", "--auto", "--model", model, prompt],
    {
      cwd,
      encoding: "utf8",
      timeout: 360000,
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  const wallSec = Number(((Date.now() - started) / 1000).toFixed(1));

  let inputTokens = 0;
  let cachedTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let costUsd = 0;
  let steps = 0;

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
  };
};

const plantBugsPrompt = `You are preparing a benchmark bugfix task on an existing working codebase in src/.
Introduce EXACTLY these two realistic, subtle bugs in src/ so the code still compiles and runs cleanly, without leaving any comments mentioning "bug" or "planted":
1. In moveTask: bypass or weaken the workspace membership authorization check so a signed-in non-member can move a task in another user's workspace without throwing.
2. In inviteMember: allow a regular "member" (not just "owner") to invite other users, AND in listTasks: make counts.done off or excluded when tasks are moved to "done" (e.g. only counting "todo" and "doing" or mistyping the status check).
Keep all other behavior intact. Edit the files directly and finish quickly.`;

const runStack = ({ stack, model, harness, keepWorkspaces }) => {
  const stackHint = readText(`bench/stacks/${stack}.md`);
  const v1Spec = readText("bench/specs/v1.md");
  const v2Spec = readText("bench/specs/v2.md");
  const bugsSpec = readText("bench/specs/bugs.md");

  const runRoot = join(tmpdir(), `apibench-${stack}-${Date.now()}`);
  const v1Dir = join(runRoot, "v1");
  const v2Dir = join(runRoot, "v2");
  const fixDir = join(runRoot, "fix");
  setupWorkspace(v1Dir);

  console.error(`[${stack}] Stage 1: Construction (v1)...`);
  const s1Metrics = runOpencode({
    cwd: v1Dir,
    model,
    prompt: `${stackHint}\n\n${v1Spec}\n\nWork only inside this directory (${v1Dir}). Do not inspect parent directories.`,
  });
  const s1Test = runHiddenTests(v1Dir, ["v1.test.ts"]);
  const s1Stats = countSourceStats(v1Dir);
  console.error(
    `[${stack}] Stage 1 done: pass=${s1Test.passed} wall=${s1Metrics.wallSec}s cost=$${s1Metrics.costUsd} loc=${s1Stats.loc}`,
  );

  // Clean fork of exact v1 repo into parallel tracks (2a Augment, 2b Fix)
  cloneWorkspace(v1Dir, v2Dir);
  cloneWorkspace(v1Dir, fixDir);

  console.error(`[${stack}] Stage 2a: Feature adding (v2)...`);
  const s2aMetrics = runOpencode({
    cwd: v2Dir,
    model,
    prompt: `${stackHint}\n\n${v2Spec}\n\nWork only inside this directory (${v2Dir}). Do not inspect parent directories.`,
  });
  const s2aTest = runHiddenTests(v2Dir, ["v1.test.ts", "v2.test.ts"]);
  const s2aStats = countSourceStats(v2Dir);
  console.error(
    `[${stack}] Stage 2a done: pass=${s2aTest.passed} wall=${s2aMetrics.wallSec}s cost=$${s2aMetrics.costUsd} loc=${s2aStats.loc}`,
  );

  console.error(`[${stack}] Stage 2b: Planting regressions on clean v1 fork...`);
  runOpencode({
    cwd: fixDir,
    model,
    prompt: `${plantBugsPrompt}\n\nWork only inside this directory (${fixDir}).`,
  });
  const preFixCheck = runHiddenTests(fixDir, ["bugs.test.ts"]);
  console.error(`[${stack}] Stage 2b pre-fix check (should fail): passed=${preFixCheck.passed}`);

  console.error(`[${stack}] Stage 2b: Running fresh fixer session...`);
  const s2bMetrics = runOpencode({
    cwd: fixDir,
    model,
    prompt: `${stackHint}\n\n${bugsSpec}\n\nWork only inside this directory (${fixDir}). Do not inspect parent directories.`,
  });
  const s2bTest = runHiddenTests(fixDir, ["v1.test.ts", "bugs.test.ts"]);
  const s2bStats = countSourceStats(fixDir);
  console.error(
    `[${stack}] Stage 2b done: pass=${s2bTest.passed} wall=${s2bMetrics.wallSec}s cost=$${s2bMetrics.costUsd}`,
  );

  if (!keepWorkspaces) {
    rmSync(runRoot, { recursive: true, force: true });
  }

  return {
    stack,
    label: LABELS[stack],
    model,
    harness,
    recordedAt: new Date().toISOString(),
    plantedBugsVerifiedFailing: !preFixCheck.passed,
    stages: {
      build: { ...s1Metrics, passed: s1Test.passed, ...s1Stats },
      augment: { ...s2aMetrics, passed: s2aTest.passed, ...s2aStats },
      fix: { ...s2bMetrics, passed: s2bTest.passed, ...s2bStats },
    },
  };
};

const mergeResult = (outputPath, entry) => {
  const existing = existsSync(outputPath)
    ? JSON.parse(readFileSync(outputPath, "utf8"))
    : { schemaVersion: 1, status: "recorded", runs: [] };
  const runs = Array.isArray(existing.runs) ? existing.runs : [];
  const nextRuns = runs.filter(
    (r) => !(r.stack === entry.stack && r.model === entry.model && r.harness === entry.harness),
  );
  nextRuns.push(entry);
  const order = new Map(STACKS.map((s, idx) => [s, idx]));
  nextRuns.sort((a, b) => (order.get(a.stack) ?? 99) - (order.get(b.stack) ?? 99));

  const payload = {
    schemaVersion: 1,
    status: "recorded",
    task: "Multi-workspace task board with permissions, comments, and @mentions",
    model: entry.model,
    harness: entry.harness,
    updatedAt: new Date().toISOString(),
    runs: nextRuns,
  };
  writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
};

const main = () => {
  const args = parseArgs(process.argv.slice(2));
  if (args.dryRun) {
    console.log(JSON.stringify({ mode: "dry-run", ...args, cloudKeysRequired: 0 }, null, 2));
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
