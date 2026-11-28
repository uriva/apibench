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

test("bug 1: internalNotes must be redacted for member and viewer in getIssue and getOrgSnapshot", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const member = await t.signUp("member@example.com");
  const viewer = await t.signUp("viewer@example.com");
  const org = await t.createOrg(owner.id, "Org");
  await t.inviteMember(owner.id, org.id, member.email, "member");
  await t.inviteMember(owner.id, org.id, viewer.email, "viewer");

  const proj = await t.createProject(owner.id, org.id, "SEC", "Security");
  const issue = await t.createIssue(owner.id, proj.id, {
    title: "Classified",
    internalNotes: "Secret root cause",
  });

  assert.equal((await t.getIssue(owner.id, issue.id)).internalNotes, "Secret root cause");
  assert.equal((await t.getIssue(member.id, issue.id)).internalNotes, null);
  assert.equal((await t.getIssue(viewer.id, issue.id)).internalNotes, null);
  assert.equal((await t.getOrgSnapshot(member.id, org.id)).projects[0].issues[0].internalNotes, null);
  assert.equal((await t.getOrgSnapshot(viewer.id, org.id)).projects[0].issues[0].internalNotes, null);
});

test("bug 2: inviteMember enforces strict hierarchy (admin cannot invite admin; member cannot invite)", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const admin = await t.signUp("admin@example.com");
  const member = await t.signUp("member@example.com");
  const cand1 = await t.signUp("cand1@example.com");
  const cand2 = await t.signUp("cand2@example.com");

  const org = await t.createOrg(owner.id, "Org");
  await t.inviteMember(owner.id, org.id, admin.email, "admin");
  await t.inviteMember(owner.id, org.id, member.email, "member");

  await assert.rejects(() => t.inviteMember(admin.id, org.id, cand1.email, "admin"));
  await assert.rejects(() => t.inviteMember(member.id, org.id, cand2.email, "viewer"));
});

test("bug 3: cross-project label attachment and cross-issue comment replies must be rejected", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const org = await t.createOrg(owner.id, "Org");
  const p1 = await t.createProject(owner.id, org.id, "P1", "P1");
  const p2 = await t.createProject(owner.id, org.id, "P2", "P2");

  const lbl2 = await t.createLabel(owner.id, p2.id, "other", "#fff");
  const i1 = await t.createIssue(owner.id, p1.id, { title: "Issue 1" });
  const i2 = await t.createIssue(owner.id, p2.id, { title: "Issue 2" });
  const c1 = await t.addComment(owner.id, i1.id, "Comment on i1");

  await assert.rejects(() =>
    t.createIssue(owner.id, p1.id, { title: "Bad", labelIds: [lbl2.id] }),
  );
  await assert.rejects(() => t.updateIssue(owner.id, i1.id, { labelIds: [lbl2.id] }));
  await assert.rejects(() => t.addComment(owner.id, i2.id, "Cross-issue reply", c1.id));
});

test("bug 4: deleting issue cleans up unread mentions and toggleReaction cleanly toggles off", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const member = await t.signUp("member@example.com");
  const org = await t.createOrg(owner.id, "Org");
  await t.inviteMember(owner.id, org.id, member.email, "member");
  const proj = await t.createProject(owner.id, org.id, "OPS", "Ops");

  const i1 = await t.createIssue(owner.id, proj.id, { title: "Incident" });
  const c = await t.addComment(owner.id, i1.id, "Ping @member@example.com");

  assert.equal(await t.getUnreadMentions(member.id, org.id), 1);
  const first = await t.toggleReaction(member.id, c.id, "eyes");
  assert.deepEqual(first, { active: true, count: 1 });
  const second = await t.toggleReaction(member.id, c.id, "eyes");
  assert.deepEqual(second, { active: false, count: 0 });
  const listed = await t.listComments(owner.id, i1.id);
  assert.deepEqual(listed[0].reactions, {});

  await t.deleteIssue(owner.id, i1.id);
  assert.equal(await t.getUnreadMentions(member.id, org.id), 0);
});
