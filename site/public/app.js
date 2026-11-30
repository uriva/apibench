const snippets = {
  run: `# Run locally with zero host OpenCode session pollution
# (bench/run.mjs isolates XDG_DATA_HOME per run and cleans it up)
npm install
node bench/run.mjs --all --model google/gemini-4-neon

# Or run completely containerized via Docker (zero cloud DB keys)
docker build -t apibench .
docker run --rm \\
  -e GEMINI_API_KEY="$GEMINI_API_KEY" \\
  -v "$(pwd)/site/public/data:/app/site/public/data" \\
  apibench node bench/run.mjs --all --model google/gemini-4-neon`,

  v1: `// Stage 1: Multi-tenant issue tracker contract in src/tracker.ts
export interface Tracker {
  signUp(email: string): Promise<User>;
  createOrg(actorId: string, name: string): Promise<{ id: string; name: string }>;
  inviteMember(actorId: string, orgId: string, email: string, role: "admin" | "member"): Promise<void>;
  createProject(actorId: string, orgId: string, key: string, name: string): Promise<{ id: string; key: string; name: string }>;
  createLabel(actorId: string, projectId: string, name: string, color: string): Promise<Label>;
  createIssue(actorId: string, projectId: string, input: IssueInput): Promise<IssueView>;
  updateIssue(actorId: string, issueId: string, patch: IssuePatch): Promise<IssueView>;
  deleteIssue(actorId: string, issueId: string): Promise<void>;
  getIssue(actorId: string, issueId: string): Promise<IssueView>;
  getOrgSnapshot(actorId: string, orgId: string): Promise<OrgSnapshot>; // internalNotes masked for non-admin
}`,

  v3: `// Stage 2 (v2) stacked on v1:
//   viewer role + threaded comments + @mentions + idempotent toggleReaction
addComment(actorId, issueId, body, parentCommentId?): Promise<CommentView>;
listComments(actorId, issueId): Promise<CommentView[]>;
getUnreadMentions(actorId, orgId): Promise<number>;
markIssueMentionsRead(actorId, issueId): Promise<void>;
toggleReaction(actorId, commentId, emoji): Promise<{ active: boolean; count: number }>;

// Stage 3 (v3) stacked on v2:
//   milestones + blocker DAG cycle detection + closing guard + live role changes + audit log
createMilestone(actorId, projectId, title, dueDate?): Promise<MilestoneView>;
assignMilestone(actorId, issueId, milestoneId): Promise<void>;
listMilestones(actorId, projectId): Promise<MilestoneView[]>;
addBlocker(actorId, issueId, blockerIssueId): Promise<void>;
removeBlocker(actorId, issueId, blockerIssueId): Promise<void>;
updateMemberRole(actorId, orgId, targetUserId, newRole): Promise<void>;
removeMember(actorId, orgId, targetUserId): Promise<void>;
listActivity(actorId, orgId): Promise<ActivityEntry[]>;`,

  test: `// bench/tests/v3.test.ts (black-box, zero library imports)
test("v3: blockers detect transitive cycles and guard closing unless owner/admin uses force", async () => {
  await t.addBlocker(member.id, a.id, b.id);
  await t.addBlocker(member.id, b.id, c.id);

  // Transitive 3-node cycle C -> A rejected
  await assert.rejects(() => t.addBlocker(member.id, c.id, a.id));

  // Member cannot close blocked issue (even with force: true)
  await assert.rejects(() => t.updateIssue(member.id, a.id, { status: "done" }, { force: true }));

  // Admin can force-close blocked issue
  const forced = await t.updateIssue(admin.id, a.id, { status: "done" }, { force: true });
  assert.equal(forced.status, "done");
});`,
};

const stackNotes = {
  instantdb: {
    runtime: "@instantdb/core + @uri/instantdb-mock (in-memory CEL + fields masking)",
    v1Desc: "Graph schema, nested InstaQL snapshot, CEL allow + fields privacy rules.",
    v2Desc: "Viewer CEL rules, threaded comments, @mentions inbox, reaction toggles.",
    v3Desc: "Milestones rollup, blocker DAG cycle check, live role revoke, audit trail.",
    fixDesc: "Restored field privacy, invite hierarchy, cross-boundary checks, cascades.",
  },
  "drizzle-pglite": {
    runtime: "drizzle-orm + @electric-sql/pglite (embedded Postgres WASM)",
    v1Desc: "Typed pgTable schema, FK cascades, Drizzle queries, RBAC & field masking.",
    v2Desc: "Viewer guard, threaded comments, @mentions cascade, idempotent reactions.",
    v3Desc: "Milestone rollups, blocker cycle traversal, role revocation, audit table.",
    fixDesc: "Fixed privacy leak, invite escalation, boundary checks, cascade & toggle.",
  },
  "sqlite-raw": {
    runtime: "node:sqlite DatabaseSync(':memory:') (zero ORM)",
    v1Desc: "Raw SQL DDL, foreign keys, prepared statements, RBAC & field redaction.",
    v2Desc: "Viewer guard, threaded comments, @mentions SQL tables, reaction toggle.",
    v3Desc: "Milestone SQL rollups, recursive blocker cycle check, role revoke, audit log.",
    fixDesc: "Fixed privacy leak, invite escalation, boundary checks, cascade & toggle.",
  },
};

const demoBody = document.getElementById("demo-body");
const replayBtn = document.getElementById("demo-replay");
const codeBlock = document.getElementById("code-block");
const copyCmdBtn = document.getElementById("copy-cmd");
const cmdStatus = document.getElementById("cmd-status");
const copySnippetBtn = document.getElementById("copy-snippet");
const barsCard = document.getElementById("bars-card");
const locSpotlight = document.getElementById("loc-spotlight");
const metricLegend = document.getElementById("metric-legend");
const resultsTbody = document.getElementById("results-tbody");
const forensicsTbody = document.getElementById("forensics-tbody");
const resultsMeta = document.getElementById("results-meta");
const resultsTakeaway = document.getElementById("results-takeaway");
const themeToggleBtn = document.getElementById("theme-toggle");

const THEME_STORAGE_KEY = "apibench-theme";

const applyTheme = (isDark) => {
  document.documentElement.classList.toggle("dark", isDark);
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
  if (themeToggleBtn) {
    const label = isDark ? "Switch to light mode" : "Switch to dark mode";
    themeToggleBtn.setAttribute("aria-label", label);
    themeToggleBtn.setAttribute("title", label);
  }
};

applyTheme(document.documentElement.classList.contains("dark"));

if (themeToggleBtn) {
  themeToggleBtn.addEventListener("click", () => {
    const nextDark = !document.documentElement.classList.contains("dark");
    applyTheme(nextDark);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextDark ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  });
}

if (window.matchMedia) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", (e) => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark") return;
    } catch {
      // ignore storage errors
    }
    applyTheme(e.matches);
  });
}

let activeStack = "instantdb";
let activeSnippet = "run";
let activeMetric = "loc";
let resultsData = null;
let traceRunId = 0;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const escapeHtml = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const fmtVal = (stage, metric, prevStage = null) => {
  if (!stage) return "-";
  if (metric === "loc") {
    if (prevStage && typeof stage.implLoc === "number" && typeof prevStage.implLoc === "number") {
      const delta = stage.implLoc - prevStage.implLoc;
      return `${delta >= 0 ? "+" : ""}${delta}`;
    }
    return `${Number(stage.implLoc ?? stage.loc ?? 0)}`;
  }
  if (metric === "cost") return `$${Number(stage.costUsd || 0).toFixed(2)}`;
  if (metric === "time") return `${Math.round(Number(stage.wallSec || 0))}s`;
  if (metric === "tools") return `${Number(stage.toolCalls?.total || 0)}`;
  return `${Math.round(Number(stage.totalTokens || 0) / 1000)}k`;
};

const numVal = (stage, metric, prevStage = null) => {
  if (!stage) return 0;
  if (metric === "loc") {
    if (prevStage && typeof stage.implLoc === "number" && typeof prevStage.implLoc === "number") {
      return Math.max(0, stage.implLoc - prevStage.implLoc);
    }
    return Number(stage.implLoc ?? stage.loc ?? 0);
  }
  if (metric === "cost") return Number(stage.costUsd || 0);
  if (metric === "time") return Number(stage.wallSec || 0);
  if (metric === "tools") return Number(stage.toolCalls?.total || 0);
  return Number(stage.totalTokens || 0);
};

const fmtTotal = (total, metric) => {
  if (metric === "loc") return `${Math.round(total).toLocaleString()} LoC`;
  if (metric === "cost") return `$${total.toFixed(2)}`;
  if (metric === "time") return `${Math.round(total)}s`;
  if (metric === "tools") return `${Math.round(total)} calls`;
  return `${Math.round(total / 1000)}k tok`;
};

const findRun = (stack) => resultsData?.runs?.find((r) => r.stack === stack) || null;

const makeBox = ({ title, passed, testsStr, stat, desc, dark = false }) => {
  const box = document.createElement("div");
  box.className = `stage-box${dark ? " is-dark" : ""}`;
  const label = testsStr ? `${passed ? "PASS" : "FAIL"} ${testsStr}` : passed ? "PASS" : "FAIL";
  const badge =
    passed === true
      ? `<span class="tag-pass">${escapeHtml(label)}</span>`
      : passed === false
        ? `<span class="tag-fail">${escapeHtml(label)}</span>`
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

const stageStatLine = (st, includeChurn = false) => {
  if (!st) return "pending run";
  const loc = st.implLoc ?? st.loc;
  const base = `${loc} impl LoC · $${st.costUsd.toFixed(2)} · ${Math.round(st.wallSec)}s`;
  if (includeChurn && typeof st.linesAdded === "number") {
    return `${base} · +${st.linesAdded}/-${st.linesRemoved}`;
  }
  return `${base} · ${Math.round(st.totalTokens / 1000)}k tok`;
};

const playTrace = async (stackKey = activeStack) => {
  const myRun = ++traceRunId;
  const note = stackNotes[stackKey];
  const run = findRun(stackKey);
  demoBody.innerHTML = "";

  const s1 = run?.stages?.v1;
  const s2 = run?.stages?.v2;
  const s3 = run?.stages?.v3;
  const fx = run?.stages?.fix;

  const tStr = (st) => (st?.testsTotal ? `${st.testsPassed}/${st.testsTotal}` : "");

  const steps = [
    () => {
      const row = document.createElement("div");
      row.className = "trace-row trace-center";
      row.innerHTML = `<div class="meta-pill">${escapeHtml(note.runtime)}</div>`;
      demoBody.appendChild(row);
    },
    () => {
      const row = document.createElement("div");
      row.className = "trace-row";
      row.appendChild(
        makeBox({
          title: "Stage 1 · Construction (v1)",
          passed: s1?.passed,
          testsStr: tStr(s1),
          stat: stageStatLine(s1, false),
          desc: note.v1Desc,
          dark: true,
        }),
      );
      demoBody.appendChild(row);
    },
    () => {
      const row = document.createElement("div");
      row.className = "trace-row";
      row.appendChild(
        makeBox({
          title: "Stage 2 · Feature Evolution A (v2 on v1)",
          passed: s2?.passed,
          testsStr: tStr(s2),
          stat: stageStatLine(s2, true),
          desc: note.v2Desc,
        }),
      );
      demoBody.appendChild(row);
    },
    () => {
      const row = document.createElement("div");
      row.className = "trace-row trace-center";
      row.innerHTML = `<div class="meta-pill">clean fork from mature v2 · parallel fresh sessions</div>`;
      demoBody.appendChild(row);
    },
    () => {
      const row = document.createElement("div");
      row.className = "trace-row fork-grid";
      row.appendChild(
        makeBox({
          title: "Stage 3 · Evolution B (v3)",
          passed: s3?.passed,
          testsStr: tStr(s3),
          stat: s3 ? `${s3.implLoc ?? s3.loc} LoC · $${s3.costUsd.toFixed(2)} · ${Math.round(s3.wallSec)}s` : "pending",
          desc: note.v3Desc,
        }),
      );
      row.appendChild(
        makeBox({
          title: "Stage 4 · 4-Bug Fix",
          passed: fx?.passed,
          testsStr: tStr(fx),
          stat: fx ? `+${fx.linesAdded}/-${fx.linesRemoved} LoC · $${fx.costUsd.toFixed(2)} · ${Math.round(fx.wallSec)}s` : "pending",
          desc: note.fixDesc,
        }),
      );
      demoBody.appendChild(row);
    },
  ];

  const delays = [100, 300, 300, 260, 340];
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
    resultsMeta.textContent = `${shortModel} · ${resultsData.harness} · k=${resultsData.k || 1}`;
  }

  if (runs.length === 0) {
    locSpotlight.innerHTML = "";
    barsCard.innerHTML = `<span class="mono muted" style="font-size:12px">No runs recorded in data/results.json yet.</span>`;
    resultsTbody.innerHTML = "";
    forensicsTbody.innerHTML = "";
    resultsTakeaway.textContent = "";
    return;
  }

  const minV1Loc = Math.min(...runs.map((r) => r.stages?.v1?.implLoc ?? Infinity));
  const minV3Loc = Math.min(...runs.map((r) => r.stages?.v3?.implLoc ?? Infinity));
  const maxV3Loc = Math.max(...runs.map((r) => r.stages?.v3?.implLoc ?? 1), 1);

  locSpotlight.innerHTML = runs
    .map((run) => {
      const l1 = run.stages?.v1?.implLoc ?? 0;
      const l2 = run.stages?.v2?.implLoc ?? l1;
      const l3 = run.stages?.v3?.implLoc ?? l2;
      const fx = run.stages?.fix;
      const d2 = Math.max(0, l2 - l1);
      const d3 = Math.max(0, l3 - l2);
      const isShortestV1 = l1 === minV1Loc;
      const isShortestV3 = l3 === minV3Loc;
      const badge = isShortestV1
        ? "shortest v1"
        : isShortestV3
          ? "shortest v3"
          : `${(l3 / minV3Loc).toFixed(2)}x v3`;
      const shortName = run.label.replace(" (node:sqlite)", "");
      return `
        <div class="loc-card${isShortestV1 || isShortestV3 ? " is-featured" : ""}">
          <div class="loc-card-top">
            <span class="loc-card-name">${escapeHtml(shortName)}</span>
            <span class="loc-badge">${escapeHtml(badge)}</span>
          </div>
          <div class="loc-big">${l1.toLocaleString()}<span class="loc-big-unit">&rarr; ${l3.toLocaleString()} LoC</span></div>
          <div class="bar-track" style="height:6px">
            <div class="bar-seg sw-1" style="width:${((l1 / maxV3Loc) * 100).toFixed(1)}%"></div>
            <div class="bar-seg sw-2" style="width:${((d2 / maxV3Loc) * 100).toFixed(1)}%"></div>
            <div class="bar-seg sw-3" style="width:${((d3 / maxV3Loc) * 100).toFixed(1)}%"></div>
          </div>
          <div class="loc-path">v1 ${l1} · v2 +${d2} · v3 +${d3}</div>
          <div class="loc-sub">fix patch ${fx ? `+${fx.linesAdded}/-${fx.linesRemoved}` : "-"} (excl. tests)</div>
        </div>
      `;
    })
    .join("");

  if (metricLegend) {
    metricLegend.innerHTML =
      activeMetric === "loc"
        ? `<span><i class="sw sw-1"></i>v1 base</span><span><i class="sw sw-2"></i>+v2</span><span><i class="sw sw-3"></i>+v3</span>`
        : `<span><i class="sw sw-1"></i>v1</span><span><i class="sw sw-2"></i>v2</span><span><i class="sw sw-3"></i>v3</span><span><i class="sw sw-4"></i>Fix</span>`;
  }

  const rows = runs.map((run) => {
    const st1 = run.stages?.v1;
    const st2 = run.stages?.v2;
    const st3 = run.stages?.v3;
    const stFx = run.stages?.fix;
    const s1 = numVal(st1, activeMetric);
    const s2 = numVal(st2, activeMetric, st1);
    const s3 = numVal(st3, activeMetric, st2);
    const fx = activeMetric === "loc" ? 0 : numVal(stFx, activeMetric);
    return { run, s1, s2, s3, fx, total: s1 + s2 + s3 + fx };
  });

  const maxTotal = Math.max(...rows.map((r) => r.total), 1);
  const minTotal = Math.min(...rows.filter((r) => r.total > 0).map((r) => r.total), maxTotal);

  barsCard.innerHTML = rows
    .map(({ run, s1, s2, s3, fx, total }) => {
      const p1 = (s1 / maxTotal) * 100;
      const p2 = (s2 / maxTotal) * 100;
      const p3 = (s3 / maxTotal) * 100;
      const p4 = (fx / maxTotal) * 100;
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
            ${p4 > 0 ? `<div class="bar-seg sw-4" style="width:${p4.toFixed(1)}%"></div>` : ""}
          </div>
        </div>
      `;
    })
    .join("");

  resultsTbody.innerHTML = rows
    .map(({ run, total }) => {
      const s1 = run.stages?.v1;
      const s2 = run.stages?.v2;
      const s3 = run.stages?.v3;
      const fx = run.stages?.fix;
      const cell = (st, prev = null) => {
        if (!st) return `<span class="muted">-</span>`;
        const mark = st.passed ? "" : ` <span class="tag-fail">FAIL</span>`;
        return `${fmtVal(st, activeMetric, prev)}${mark}`;
      };
      const fixCell =
        activeMetric === "loc"
          ? fx
            ? `+${fx.linesAdded}/-${fx.linesRemoved}`
            : "-"
          : cell(fx);
      const locRange =
        s1 && s3 ? `${s1.implLoc}&#8594;${s3.implLoc}` : "-";
      return `
        <tr>
          <td class="mono"><strong>${escapeHtml(run.label)}</strong></td>
          <td class="mono">${cell(s1)}</td>
          <td class="mono">${cell(s2, s1)}</td>
          <td class="mono">${cell(s3, s2)}</td>
          <td class="mono">${fixCell}</td>
          <td class="mono"><strong>${fmtTotal(total, activeMetric)}</strong></td>
          <td class="mono"><strong>${locRange}</strong></td>
        </tr>
      `;
    })
    .join("");

  forensicsTbody.innerHTML = rows
    .map(({ run }) => {
      const s1 = run.stages?.v1;
      const s2 = run.stages?.v2;
      const s3 = run.stages?.v3;
      const fx = run.stages?.fix;
      const locGrowth =
        s1 && s3 ? `${s1.implLoc}&#8594;${s2?.implLoc ?? "?"}&#8594;${s3.implLoc}` : "-";
      const featChurn =
        s2 && s3
          ? `+${(s2.linesAdded || 0) + (s3.linesAdded || 0)}/-${(s2.linesRemoved || 0) + (s3.linesRemoved || 0)}`
          : "-";
      const fixPatch = fx ? `+${fx.linesAdded || 0}/-${fx.linesRemoved || 0}` : "-";
      const nmReads =
        (s1?.toolCalls?.nodeModulesReads || 0) +
        (s2?.toolCalls?.nodeModulesReads || 0) +
        (s3?.toolCalls?.nodeModulesReads || 0) +
        (fx?.toolCalls?.nodeModulesReads || 0);
      const passedTests =
        (s1?.testsPassed || 0) + (s2?.testsPassed || 0) + (s3?.testsPassed || 0) + (fx?.testsPassed || 0);
      const totalTests =
        (s1?.testsTotal || 0) + (s2?.testsTotal || 0) + (s3?.testsTotal || 0) + (fx?.testsTotal || 0);
      const allPass = s1?.passed && s2?.passed && s3?.passed && fx?.passed;
      return `
        <tr>
          <td class="mono"><strong>${escapeHtml(run.label)}</strong></td>
          <td class="mono">${locGrowth}</td>
          <td class="mono muted">${featChurn}</td>
          <td class="mono muted">${fixPatch}</td>
          <td class="mono muted">${nmReads}</td>
          <td class="mono">${allPass ? `<span class="tag-pass">${passedTests}/${totalTests}</span>` : `<span class="tag-fail">${passedTests}/${totalTests}</span>`}</td>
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
    /(#[^\n]*|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:import|from|const|let|async|await|return|export|interface|type|new|test|docker|node|npm)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*(?=\s*\()|\b[A-Za-z_$][\w$]*(?=\s*:))/g;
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
    } else if (/^(import|from|const|let|async|await|return|export|interface|type|new|test|docker|node|npm)$/.test(tok)) {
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
    await navigator.clipboard.writeText("node bench/run.mjs --all --model google/gemini-4-neon");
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
  setSnippet("run");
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
