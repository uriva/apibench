import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const loadCreateTracker = async () => {
  const dir = process.env.WORKSPACE_DIR;
  if (!dir) throw new Error("WORKSPACE_DIR env var is required");
  const modUrl = pathToFileURL(resolve(dir, "src/tracker.ts")).href;
  const mod = await import(modUrl);
  return mod.createTracker;
};

test("v3: milestones enforce project boundaries and compute live done/total rollups", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const member = await t.signUp("member@example.com");
  const viewer = await t.signUp("viewer@example.com");

  const org = await t.createOrg(owner.id, "Acme");
  await t.inviteMember(owner.id, org.id, member.email, "member");
  await t.inviteMember(owner.id, org.id, viewer.email, "viewer");

  const pA = await t.createProject(owner.id, org.id, "A", "Project A");
  const pB = await t.createProject(owner.id, org.id, "B", "Project B");

  // Member & viewer cannot create milestone
  await assert.rejects(() => t.createMilestone(member.id, pA.id, "M1"));
  await assert.rejects(() => t.createMilestone(viewer.id, pA.id, "M1"));

  const mA = await t.createMilestone(owner.id, pA.id, "Launch", "2026-12-31");
  const mB = await t.createMilestone(owner.id, pB.id, "Other", null);
  assert.equal(mA.totalIssues, 0);
  assert.equal(mA.doneIssues, 0);

  const i1 = await t.createIssue(member.id, pA.id, { title: "Task 1" });
  const i2 = await t.createIssue(member.id, pA.id, { title: "Task 2" });

  // Cross-project milestone assignment must fail
  await assert.rejects(() => t.assignMilestone(owner.id, i1.id, mB.id));
  // Viewer cannot assign milestone
  await assert.rejects(() => t.assignMilestone(viewer.id, i1.id, mA.id));

  await t.assignMilestone(member.id, i1.id, mA.id);
  await t.assignMilestone(member.id, i2.id, mA.id);
  await t.updateIssue(member.id, i1.id, { status: "done" });

  let list = await t.listMilestones(viewer.id, pA.id);
  assert.equal(list.length, 1);
  assert.equal(list[0].totalIssues, 2);
  assert.equal(list[0].doneIssues, 1);

  // Deleting i2 drops totalIssues to 1
  await t.deleteIssue(owner.id, i2.id);
  list = await t.listMilestones(owner.id, pA.id);
  assert.equal(list[0].totalIssues, 1);
  assert.equal(list[0].doneIssues, 1);

  // Unassigning i1 drops both counts to 0
  await t.assignMilestone(owner.id, i1.id, null);
  list = await t.listMilestones(owner.id, pA.id);
  assert.equal(list[0].totalIssues, 0);
  assert.equal(list[0].doneIssues, 0);
});

test("v3: blockers detect transitive cycles and guard closing unless owner/admin uses force", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const admin = await t.signUp("admin@example.com");
  const member = await t.signUp("member@example.com");
  const outsider = await t.signUp("outsider@example.com");

  const org1 = await t.createOrg(owner.id, "Org 1");
  const org2 = await t.createOrg(outsider.id, "Org 2");
  await t.inviteMember(owner.id, org1.id, admin.email, "admin");
  await t.inviteMember(owner.id, org1.id, member.email, "member");

  const p1 = await t.createProject(owner.id, org1.id, "ENG", "Eng");
  const p2 = await t.createProject(outsider.id, org2.id, "EXT", "Ext");

  const a = await t.createIssue(member.id, p1.id, { title: "A" });
  const b = await t.createIssue(member.id, p1.id, { title: "B" });
  const c = await t.createIssue(member.id, p1.id, { title: "C" });
  const ext = await t.createIssue(outsider.id, p2.id, { title: "Ext" });

  // Self-block rejected
  await assert.rejects(() => t.addBlocker(member.id, a.id, a.id));
  // Cross-org block rejected
  await assert.rejects(() => t.addBlocker(owner.id, a.id, ext.id));

  // Build chain: A blocked by B, B blocked by C
  await t.addBlocker(member.id, a.id, b.id);
  await t.addBlocker(member.id, b.id, c.id);
  // Idempotent repeat succeeds
  await t.addBlocker(member.id, a.id, b.id);

  // Transitive 3-node cycle C blocked by A MUST be rejected
  await assert.rejects(() => t.addBlocker(member.id, c.id, a.id));
  // Direct 2-node cycle B blocked by A MUST be rejected
  await assert.rejects(() => t.addBlocker(member.id, b.id, a.id));

  // Closing A while B is open fails for member (even with force: true) and for owner without force
  await assert.rejects(() => t.updateIssue(member.id, a.id, { status: "done" }));
  await assert.rejects(() => t.updateIssue(member.id, a.id, { status: "done" }, { force: true }));
  await assert.rejects(() => t.updateIssue(owner.id, a.id, { status: "done" }));

  // Admin CAN force-close A
  const forced = await t.updateIssue(admin.id, a.id, { status: "done" }, { force: true });
  assert.equal(forced.status, "done");

  // Reopen A, close C then close B normally, then member can close A without force
  await t.updateIssue(member.id, a.id, { status: "open" });
  await t.updateIssue(member.id, c.id, { status: "done" });
  await t.updateIssue(member.id, b.id, { status: "done" });
  const closed = await t.updateIssue(member.id, a.id, { status: "done" });
  assert.equal(closed.status, "done");
});

test("v3: updateMemberRole and removeMember enforce last-owner protection and instant permission changes", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const admin = await t.signUp("admin@example.com");
  const member = await t.signUp("member@example.com");

  const org = await t.createOrg(owner.id, "Acme");
  await t.inviteMember(owner.id, org.id, admin.email, "admin");
  await t.inviteMember(owner.id, org.id, member.email, "member");

  const proj = await t.createProject(owner.id, org.id, "CORE", "Core");
  const issue = await t.createIssue(owner.id, proj.id, {
    title: "Secret plan",
    internalNotes: "Top secret",
  });

  // Admin cannot update roles
  await assert.rejects(() => t.updateMemberRole(admin.id, org.id, member.id, "admin"));
  // Cannot demote or remove the last owner
  await assert.rejects(() => t.updateMemberRole(owner.id, org.id, owner.id, "admin"));
  await assert.rejects(() => t.removeMember(owner.id, org.id, owner.id));

  // Demote admin -> member: immediately loses internalNotes visibility
  assert.equal((await t.getIssue(admin.id, issue.id)).internalNotes, "Top secret");
  await t.updateMemberRole(owner.id, org.id, admin.id, "member");
  assert.equal((await t.getIssue(admin.id, issue.id)).internalNotes, null);

  // Demote admin -> viewer: immediately loses write ability
  await t.updateMemberRole(owner.id, org.id, admin.id, "viewer");
  await assert.rejects(() => t.createIssue(admin.id, proj.id, { title: "Blocked" }));

  // Promote member -> admin: immediately gains internalNotes and can remove viewer
  await t.updateMemberRole(owner.id, org.id, member.id, "admin");
  assert.equal((await t.getIssue(member.id, issue.id)).internalNotes, "Top secret");
  // New admin still cannot remove owner
  await assert.rejects(() => t.removeMember(member.id, org.id, owner.id));
  // New admin CAN remove demoted viewer
  await t.removeMember(member.id, org.id, admin.id);
  // Removed user immediately loses read access
  await assert.rejects(() => t.getOrgSnapshot(admin.id, org.id));
  await assert.rejects(() => t.getIssue(admin.id, issue.id));
});

test("v3: listActivity records chronological audit entries for successful mutations only", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const member = await t.signUp("member@example.com");
  const viewer = await t.signUp("viewer@example.com");
  const outsider = await t.signUp("outsider@example.com");

  const org = await t.createOrg(owner.id, "AuditCo");
  await t.inviteMember(owner.id, org.id, member.email, "member");
  await t.inviteMember(owner.id, org.id, viewer.email, "viewer");
  const proj = await t.createProject(owner.id, org.id, "AUD", "Audit");
  const ms = await t.createMilestone(owner.id, proj.id, "Q4");

  const issue = await t.createIssue(member.id, proj.id, { title: "Audit me" });
  await t.updateIssue(member.id, issue.id, { status: "in_progress" });
  await t.assignMilestone(member.id, issue.id, ms.id);
  // Failed action must NOT create an audit entry
  await assert.rejects(() => t.deleteIssue(member.id, issue.id));
  await t.deleteIssue(owner.id, issue.id);
  await t.updateMemberRole(owner.id, org.id, member.id, "admin");
  await t.removeMember(owner.id, org.id, member.id);

  // Viewer can read activity, outsider and removed member cannot
  await assert.rejects(() => t.listActivity(outsider.id, org.id));
  await assert.rejects(() => t.listActivity(member.id, org.id));

  const log = await t.listActivity(viewer.id, org.id);
  assert.deepEqual(
    log.map((e) => e.action),
    [
      "issue.created",
      "issue.updated",
      "milestone.assigned",
      "issue.deleted",
      "member.role_updated",
      "member.removed",
    ],
  );
  assert.equal(log[0].actorEmail, "member@example.com");
  assert.equal(log[3].actorEmail, "owner@example.com");
  assert.ok(log.every((e) => typeof e.summary === "string" && e.summary.length > 0));
});
