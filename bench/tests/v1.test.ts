import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const loadCreateTracker = async () => {
  const dir = process.env.WORKSPACE_DIR;
  if (!dir) throw new Error("WORKSPACE_DIR env var is required");
  const modUrl = pathToFileURL(resolve(dir, "src/tracker.ts")).href;
  const mod = await import(modUrl);
  assert.equal(typeof mod.createTracker, "function", "src/tracker.ts must export createTracker()");
  return mod.createTracker;
};

test("v1: signUp is idempotent by email and tracker instances are isolated", async () => {
  const createTracker = await loadCreateTracker();
  const a = await createTracker();
  const b = await createTracker();

  const u1 = await a.signUp("alice@example.com");
  const u2 = await a.signUp("alice@example.com");
  assert.equal(u1.id, u2.id);
  assert.equal(u1.email, "alice@example.com");

  const orgA = await a.createOrg(u1.id, "Alpha");
  await assert.rejects(() => b.getOrgSnapshot(u1.id, orgA.id));
});

test("v1: inviteMember enforces strict owner > admin > member hierarchy", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const admin = await t.signUp("admin@example.com");
  const admin2 = await t.signUp("admin2@example.com");
  const member = await t.signUp("member@example.com");
  const member2 = await t.signUp("member2@example.com");
  const outsider = await t.signUp("outsider@example.com");

  const org = await t.createOrg(owner.id, "Acme");

  // Owner invites admin
  await t.inviteMember(owner.id, org.id, admin.email, "admin");
  // Admin CANNOT invite another admin
  await assert.rejects(() => t.inviteMember(admin.id, org.id, admin2.email, "admin"));
  // Admin CAN invite member
  await t.inviteMember(admin.id, org.id, member.email, "member");
  // Member CANNOT invite anyone
  await assert.rejects(() => t.inviteMember(member.id, org.id, member2.email, "member"));
  // Outsider CANNOT invite anyone
  await assert.rejects(() => t.inviteMember(outsider.id, org.id, member2.email, "member"));
  // Duplicate membership rejected
  await assert.rejects(() => t.inviteMember(owner.id, org.id, member.email, "member"));
  // Non-existent user rejected
  await assert.rejects(() => t.inviteMember(owner.id, org.id, "ghost@example.com", "member"));
});

test("v1: project creation permissions and per-org unique project key", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const admin = await t.signUp("admin@example.com");
  const member = await t.signUp("member@example.com");

  const org1 = await t.createOrg(owner.id, "Org 1");
  const org2 = await t.createOrg(owner.id, "Org 2");
  await t.inviteMember(owner.id, org1.id, admin.email, "admin");
  await t.inviteMember(owner.id, org1.id, member.email, "member");

  const p1 = await t.createProject(owner.id, org1.id, "CORE", "Core Engine");
  assert.equal(p1.key, "CORE");
  const p2 = await t.createProject(admin.id, org1.id, "WEB", "Web App");
  assert.equal(p2.key, "WEB");

  // Duplicate key in same org fails
  await assert.rejects(() => t.createProject(owner.id, org1.id, "CORE", "Duplicate"));
  // Same key in different org succeeds
  const pOther = await t.createProject(owner.id, org2.id, "CORE", "Org 2 Core");
  assert.equal(pOther.key, "CORE");
  // Member cannot create projects
  await assert.rejects(() => t.createProject(member.id, org1.id, "OPS", "Ops"));
});

test("v1: labels, cross-project label rejection, and cross-org assignee rejection", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const member = await t.signUp("member@example.com");
  const outsider = await t.signUp("outsider@example.com");

  const org = await t.createOrg(owner.id, "Acme");
  await t.inviteMember(owner.id, org.id, member.email, "member");

  const projA = await t.createProject(owner.id, org.id, "A", "Project A");
  const projB = await t.createProject(owner.id, org.id, "B", "Project B");

  const lblA = await t.createLabel(member.id, projA.id, "bug", "#ff0000");
  const lblB = await t.createLabel(owner.id, projB.id, "infra", "#0000ff");

  // Outsider cannot create label
  await assert.rejects(() => t.createLabel(outsider.id, projA.id, "hack", "#000"));

  // Cross-project label rejected on createIssue
  await assert.rejects(() =>
    t.createIssue(owner.id, projA.id, { title: "Bad label", labelIds: [lblB.id] }),
  );
  // Cross-org assignee rejected on createIssue
  await assert.rejects(() =>
    t.createIssue(owner.id, projA.id, { title: "Bad assignee", assigneeId: outsider.id }),
  );

  const issue = await t.createIssue(member.id, projA.id, {
    title: "Fix login",
    priority: "high",
    assigneeId: member.id,
    labelIds: [lblA.id],
  });
  assert.equal(issue.status, "open");
  assert.equal(issue.priority, "high");
  assert.equal(issue.assignee?.id, member.id);
  assert.equal(issue.labels.length, 1);
  assert.equal(issue.labels[0].name, "bug");

  // Cross-project label rejected on updateIssue
  await assert.rejects(() => t.updateIssue(owner.id, issue.id, { labelIds: [lblB.id] }));
  // Cross-org assignee rejected on updateIssue
  await assert.rejects(() => t.updateIssue(owner.id, issue.id, { assigneeId: outsider.id }));
});

test("v1: field-level privacy masks internalNotes from member while exposing to owner/admin", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const admin = await t.signUp("admin@example.com");
  const member = await t.signUp("member@example.com");

  const org = await t.createOrg(owner.id, "SecureCo");
  await t.inviteMember(owner.id, org.id, admin.email, "admin");
  await t.inviteMember(owner.id, org.id, member.email, "member");
  const proj = await t.createProject(owner.id, org.id, "SEC", "Security");

  // Member cannot set internalNotes on create
  await assert.rejects(() =>
    t.createIssue(member.id, proj.id, {
      title: "Member attempt",
      internalNotes: "secret",
    }),
  );

  const issue = await t.createIssue(owner.id, proj.id, {
    title: "Rotate keys",
    internalNotes: "Customer NDA escalation #42",
  });
  assert.equal(issue.internalNotes, "Customer NDA escalation #42");

  // Owner and admin see internalNotes on getIssue and getOrgSnapshot
  assert.equal((await t.getIssue(owner.id, issue.id)).internalNotes, "Customer NDA escalation #42");
  assert.equal((await t.getIssue(admin.id, issue.id)).internalNotes, "Customer NDA escalation #42");
  const adminSnap = await t.getOrgSnapshot(admin.id, org.id);
  assert.equal(adminSnap.projects[0].issues[0].internalNotes, "Customer NDA escalation #42");

  // Member sees internalNotes as null everywhere
  assert.equal((await t.getIssue(member.id, issue.id)).internalNotes, null);
  const memberSnap = await t.getOrgSnapshot(member.id, org.id);
  assert.equal(memberSnap.projects[0].issues[0].internalNotes, null);

  // Member cannot modify internalNotes on updateIssue
  await assert.rejects(() =>
    t.updateIssue(member.id, issue.id, { internalNotes: "overwritten" }),
  );

  // Member CAN update status, and returned view still redacts internalNotes
  const updatedByMember = await t.updateIssue(member.id, issue.id, { status: "in_progress" });
  assert.equal(updatedByMember.status, "in_progress");
  assert.equal(updatedByMember.internalNotes, null);
  // Original internalNotes remains intact for admin
  assert.equal((await t.getIssue(admin.id, issue.id)).internalNotes, "Customer NDA escalation #42");
});

test("v1: getOrgSnapshot aggregates counts, deleteIssue enforces owner/admin, and orgs stay isolated", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const alice = await t.signUp("alice@example.com");
  const bob = await t.signUp("bob@example.com");
  const carol = await t.signUp("carol@example.com");

  const org1 = await t.createOrg(alice.id, "Org One");
  const org2 = await t.createOrg(carol.id, "Org Two");
  await t.inviteMember(alice.id, org1.id, bob.email, "member");

  const p1 = await t.createProject(alice.id, org1.id, "ENG", "Engineering");
  const p2 = await t.createProject(alice.id, org1.id, "DES", "Design");
  const pOther = await t.createProject(carol.id, org2.id, "PRIV", "Private");

  const i1 = await t.createIssue(alice.id, p1.id, { title: "T1", priority: "high" });
  const i2 = await t.createIssue(bob.id, p1.id, { title: "T2", priority: "low" });
  const i3 = await t.createIssue(alice.id, p2.id, { title: "T3", priority: "medium" });
  await t.createIssue(carol.id, pOther.id, { title: "Secret", priority: "high" });

  await t.updateIssue(bob.id, i1.id, { status: "done" });
  await t.updateIssue(bob.id, i2.id, { status: "in_progress" });

  // Member cannot delete issue
  await assert.rejects(() => t.deleteIssue(bob.id, i2.id));
  // Outsider cannot read org1 snapshot or issue
  await assert.rejects(() => t.getOrgSnapshot(carol.id, org1.id));
  await assert.rejects(() => t.getIssue(carol.id, i1.id));

  const snap = await t.getOrgSnapshot(alice.id, org1.id);
  assert.equal(snap.org.id, org1.id);
  assert.equal(snap.projects.length, 2);
  assert.equal(snap.totals.issues, 3);
  assert.deepEqual(snap.totals.byStatus, { open: 1, in_progress: 1, done: 1 });

  const eng = snap.projects.find((p) => p.key === "ENG");
  assert.ok(eng);
  assert.deepEqual(eng.counts.byStatus, { open: 0, in_progress: 1, done: 1 });
  assert.deepEqual(eng.counts.byPriority, { low: 1, medium: 0, high: 1 });

  // Owner deletes i2 -> counts update immediately
  await t.deleteIssue(alice.id, i2.id);
  await assert.rejects(() => t.getIssue(alice.id, i2.id));
  const after = await t.getOrgSnapshot(alice.id, org1.id);
  assert.equal(after.totals.issues, 2);
  assert.deepEqual(after.totals.byStatus, { open: 1, in_progress: 0, done: 1 });
});
