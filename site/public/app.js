const snippets = {
  docker: `# Build once (zero secrets baked into the image)
docker build -t apibench .

# Run all 3 libraries inside an isolated container
# Model key is passed only at runtime; zero cloud DB keys needed
docker run --rm \\
  -e GEMINI_API_KEY="$GEMINI_API_KEY" \\
  -v "$(pwd)/site/public/data:/app/site/public/data" \\
  apibench node bench/run.mjs --all --model google/gemini-4-neon`,

  v1: `// Stage 1: Construction (v1) shared contract in src/board.ts
export interface Board {
  signUp(email: string): Promise<{ id: string; email: string }>;
  createWorkspace(actorId: string, name: string): Promise<{ id: string; name: string }>;
  inviteMember(actorId: string, workspaceId: string, email: string, role: "member"): Promise<void>;
  createTask(actorId: string, workspaceId: string, title: string): Promise<Task>;
  moveTask(actorId: string, taskId: string, status: TaskStatus): Promise<void>;
  deleteTask(actorId: string, taskId: string): Promise<void>;
  listTasks(actorId: string, workspaceId: string): Promise<{
    tasks: Task[];
    counts: { todo: number; doing: number; done: number };
  }>;
}`,

  v2: `// Stage 2a: Feature adding (v2) forked cleanly from v1
// 1. Add read-only "viewer" role enforced at the permission boundary
// 2. Add task comments, @email mentions, unread counts, and cascade cleanup

addComment(actorId: string, taskId: string, body: string): Promise<Comment>;
listComments(actorId: string, taskId: string): Promise<Comment[]>;
getUnreadMentions(actorId: string, workspaceId: string): Promise<number>;
markTaskMentionsRead(actorId: string, taskId: string): Promise<void>;`,

  test: `// bench/tests/v2.test.ts (black-box, zero library imports)
test("v2: @mentions increment unread count, deduplicate, clear on read, and clean up on delete", async () => {
  const board = await createBoard();
  const alice = await board.signUp("alice@example.com");
  const bob = await board.signUp("bob@example.com");
  const ws = await board.createWorkspace(alice.id, "Eng");
  await board.inviteMember(alice.id, ws.id, bob.email, "member");

  const t1 = await board.createTask(alice.id, ws.id, "Ship v2");
  const t2 = await board.createTask(alice.id, ws.id, "Clean up");

  await board.addComment(alice.id, t1.id, \`Hey @\${bob.email} and @\${bob.email}\`);
  await board.addComment(alice.id, t2.id, \`@\${bob.email} check this too\`);
  assert.equal(await board.getUnreadMentions(bob.id, ws.id), 2);

  await board.markTaskMentionsRead(bob.id, t1.id);
  assert.equal(await board.getUnreadMentions(bob.id, ws.id), 1);

  await board.deleteTask(alice.id, t2.id);
  assert.equal(await board.getUnreadMentions(bob.id, ws.id), 0);
});`,
};

const stackNotes = {
  instantdb: {
    runtime: "@instantdb/core + @uri/instantdb-mock (in-memory CEL rules)",
    v1Desc: "Graph schema, links, InstaQL queries, and declarative CEL perms.",
    v2Desc: "Added viewer CEL rules, comments/mentions entities, unread queries.",
    fixDesc: "Restored moveTask & inviteMember auth rules and done count.",
  },
  "drizzle-pglite": {
    runtime: "drizzle-orm + @electric-sql/pglite (embedded Postgres WASM)",
    v1Desc: "pgTable schema, foreign keys, Drizzle queries, workspace guards.",
    v2Desc: "Added comments/mentions tables, viewer guard, cascade cleanup.",
    fixDesc: "Fixed moveTask membership check, owner-only invite, done count.",
  },
  "sqlite-raw": {
    runtime: "node:sqlite DatabaseSync(':memory:') (zero ORM)",
    v1Desc: "SQL DDL tables, foreign keys, prepared statements, role checks.",
    v2Desc: "Added viewer role check, comments/mentions SQL tables & queries.",
    fixDesc: "Fixed moveTask membership check, owner-only invite, done count.",
  },
};

const demoBody = document.getElementById("demo-body");
const replayBtn = document.getElementById("demo-replay");
const codeBlock = document.getElementById("code-block");
const copyCmdBtn = document.getElementById("copy-cmd");
const cmdStatus = document.getElementById("cmd-status");
const copySnippetBtn = document.getElementById("copy-snippet");
const barsCard = document.getElementById("bars-card");
const resultsTbody = document.getElementById("results-tbody");
const resultsMeta = document.getElementById("results-meta");
const resultsTakeaway = document.getElementById("results-takeaway");

let activeStack = "instantdb";
let activeSnippet = "docker";
let activeMetric = "cost";
let resultsData = null;
let traceRunId = 0;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const escapeHtml = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const fmtVal = (stage, metric) => {
  if (!stage) return "-";
  if (metric === "cost") return `$${Number(stage.costUsd || 0).toFixed(2)}`;
  if (metric === "time") return `${Math.round(Number(stage.wallSec || 0))}s`;
  return `${Math.round(Number(stage.totalTokens || 0) / 1000)}k`;
};

const numVal = (stage, metric) => {
  if (!stage) return 0;
  if (metric === "cost") return Number(stage.costUsd || 0);
  if (metric === "time") return Number(stage.wallSec || 0);
  return Number(stage.totalTokens || 0);
};

const fmtTotal = (total, metric) => {
  if (metric === "cost") return `$${total.toFixed(2)}`;
  if (metric === "time") return `${Math.round(total)}s`;
  return `${Math.round(total / 1000)}k tok`;
};

const findRun = (stack) => resultsData?.runs?.find((r) => r.stack === stack) || null;

const makeBox = ({ title, passed, stat, desc, dark = false }) => {
  const box = document.createElement("div");
  box.className = `stage-box${dark ? " is-dark" : ""}`;
  const badge =
    passed === true
      ? `<span class="tag-pass">PASS</span>`
      : passed === false
        ? `<span class="tag-fail">FAIL</span>`
        : "";
  box.innerHTML = `
    <div class="stage-top">
      <span class="stage-title">${escapeHtml(title)}</span>
      ${badge}
    </div>
    <div class="stage-stat">${escapeHtml(stat)}</div>
    <div class="stage-desc">${escapeHtml(desc)}</div>
  `;
  return box;
};

const playTrace = async (stackKey = activeStack) => {
  const myRun = ++traceRunId;
  const note = stackNotes[stackKey];
  const run = findRun(stackKey);
  demoBody.innerHTML = "";

  const b = run?.stages?.build;
  const a = run?.stages?.augment;
  const f = run?.stages?.fix;

  const steps = [
    () => {
      const row = document.createElement("div");
      row.className = "trace-row trace-center";
      row.innerHTML = `<div class="meta-pill">${escapeHtml(note.runtime)} · 0 cloud keys</div>`;
      demoBody.appendChild(row);
    },
    () => {
      const row = document.createElement("div");
      row.className = "trace-row";
      row.appendChild(
        makeBox({
          title: "Stage 1 · Construction (v1)",
          passed: b?.passed,
          stat: b
            ? `$${b.costUsd.toFixed(2)} · ${Math.round(b.wallSec)}s · ${Math.round(b.totalTokens / 1000)}k tok · ${b.loc} LoC`
            : "pending run",
          desc: note.v1Desc,
          dark: true,
        }),
      );
      demoBody.appendChild(row);
    },
    () => {
      const row = document.createElement("div");
      row.className = "trace-row trace-center";
      row.innerHTML = `<div class="meta-pill">clean fork from v1 · fresh sessions in parallel</div>`;
      demoBody.appendChild(row);
    },
    () => {
      const row = document.createElement("div");
      row.className = "trace-row fork-grid";
      row.appendChild(
        makeBox({
          title: "2a · Feature (v2)",
          passed: a?.passed,
          stat: a
            ? `$${a.costUsd.toFixed(2)} · ${Math.round(a.wallSec)}s · ${a.loc} LoC`
            : "pending",
          desc: note.v2Desc,
        }),
      );
      row.appendChild(
        makeBox({
          title: "2b · Bugfix",
          passed: f?.passed,
          stat: f ? `$${f.costUsd.toFixed(2)} · ${Math.round(f.wallSec)}s` : "pending",
          desc: note.fixDesc,
        }),
      );
      demoBody.appendChild(row);
    },
  ];

  const delays = [120, 360, 320, 380];
  for (let i = 0; i < steps.length; i += 1) {
    await wait(delays[i]);
    if (traceRunId !== myRun) return;
    steps[i]();
  }
};

const renderResults = () => {
  const runs = resultsData?.runs || [];
  if (resultsData?.model && resultsData?.harness) {
    const shortModel = resultsData.model.includes("/")
      ? resultsData.model.split("/")[1]
      : resultsData.model;
    resultsMeta.textContent = `${shortModel} · ${resultsData.harness} · k=1`;
  }

  if (runs.length === 0) {
    barsCard.innerHTML = `<span class="mono muted" style="font-size:12px">No runs recorded in data/results.json yet.</span>`;
    resultsTbody.innerHTML = "";
    resultsTakeaway.textContent = "";
    return;
  }

  const rows = runs.map((run) => {
    const v1 = numVal(run.stages?.build, activeMetric);
    const v2 = numVal(run.stages?.augment, activeMetric);
    const fix = numVal(run.stages?.fix, activeMetric);
    return { run, v1, v2, fix, total: v1 + v2 + fix };
  });

  const maxTotal = Math.max(...rows.map((r) => r.total), 1);
  const minTotal = Math.min(...rows.filter((r) => r.total > 0).map((r) => r.total), maxTotal);

  barsCard.innerHTML = rows
    .map(({ run, v1, v2, fix, total }) => {
      const p1 = (v1 / maxTotal) * 100;
      const p2 = (v2 / maxTotal) * 100;
      const p3 = (fix / maxTotal) * 100;
      const mult = minTotal > 0 ? `${(total / minTotal).toFixed(2)}x` : "1.00x";
      return `
        <div class="bar-row">
          <div class="bar-meta">
            <span class="mono"><strong>${escapeHtml(run.label)}</strong></span>
            <span class="mono muted">${fmtTotal(total, activeMetric)} · ${mult}</span>
          </div>
          <div class="bar-track">
            <div class="bar-seg sw-1" style="width:${p1.toFixed(1)}%"></div>
            <div class="bar-seg sw-2" style="width:${p2.toFixed(1)}%"></div>
            <div class="bar-seg sw-3" style="width:${p3.toFixed(1)}%"></div>
          </div>
        </div>
      `;
    })
    .join("");

  resultsTbody.innerHTML = rows
    .map(({ run, total }) => {
      const b = run.stages?.build;
      const a = run.stages?.augment;
      const f = run.stages?.fix;
      const cell = (st) => {
        if (!st) return `<span class="muted">-</span>`;
        const mark = st.passed ? "" : ` <span class="tag-fail">FAIL</span>`;
        return `${fmtVal(st, activeMetric)}${mark}`;
      };
      const locStr = b?.implLoc ? `${b.implLoc}` : b ? `${b.loc}` : "-";
      return `
        <tr>
          <td class="mono"><strong>${escapeHtml(run.label)}</strong></td>
          <td class="mono">${cell(b)}</td>
          <td class="mono">${cell(a)}</td>
          <td class="mono">${cell(f)}</td>
          <td class="mono"><strong>${fmtTotal(total, activeMetric)}</strong></td>
          <td class="mono muted">${locStr}</td>
        </tr>
      `;
    })
    .join("");

  if (resultsData?.takeaway) {
    resultsTakeaway.innerHTML = `<strong>Takeaway:</strong> ${escapeHtml(resultsData.takeaway)}`;
  }
};

const highlightCode = (source) => {
  const tokenRe =
    /(#[^\n]*|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:import|from|const|let|async|await|return|export|interface|type|new|test|docker|node)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*(?=\s*\()|\b[A-Za-z_$][\w$]*(?=\s*:))/g;
  let out = "";
  let lastIndex = 0;
  for (const match of source.matchAll(tokenRe)) {
    const idx = match.index ?? 0;
    out += escapeHtml(source.slice(lastIndex, idx));
    const tok = match[0];
    const escaped = escapeHtml(tok);
    if (tok.startsWith("//") || tok.startsWith("#")) {
      out += `<span class="tok-cmt">${escaped}</span>`;
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
      out += `<span class="tok-str">${escaped}</span>`;
    } else if (/^\d/.test(tok)) {
      out += `<span class="tok-num">${escaped}</span>`;
    } else if (/^(import|from|const|let|async|await|return|export|interface|type|new|test|docker|node)$/.test(tok)) {
      out += `<span class="tok-kw">${escaped}</span>`;
    } else if (source[idx + tok.length] === "(") {
      out += `<span class="tok-fn">${escaped}</span>`;
    } else {
      out += `<span class="tok-key">${escaped}</span>`;
    }
    lastIndex = idx + tok.length;
  }
  out += escapeHtml(source.slice(lastIndex));
  return out;
};

const setSnippet = (name) => {
  activeSnippet = name;
  codeBlock.innerHTML = highlightCode(snippets[name]);
};

document.querySelectorAll(".demo-tab[data-stack]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".demo-tab[data-stack]").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    activeStack = btn.dataset.stack;
    playTrace(activeStack);
  });
});

document.querySelectorAll(".demo-tab[data-metric]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".demo-tab[data-metric]").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    activeMetric = btn.dataset.metric;
    renderResults();
  });
});

document.querySelectorAll(".code-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".code-tab").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    setSnippet(btn.dataset.snippet);
  });
});

replayBtn.addEventListener("click", () => playTrace(activeStack));

copyCmdBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText("docker build -t apibench .");
    cmdStatus.textContent = "copied";
    setTimeout(() => {
      cmdStatus.textContent = "copy";
    }, 1500);
  } catch {
    cmdStatus.textContent = "copy";
  }
});

copySnippetBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(snippets[activeSnippet]);
    copySnippetBtn.textContent = "Copied";
    setTimeout(() => {
      copySnippetBtn.textContent = "Copy";
    }, 1500);
  } catch {
    copySnippetBtn.textContent = "Copy";
  }
});

const init = async () => {
  setSnippet("docker");
  try {
    const res = await fetch("./data/results.json");
    if (res.ok) resultsData = await res.json();
  } catch {
    resultsData = null;
  }
  renderResults();
  playTrace(activeStack);
};

init();
