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

test("v2: viewer role can read (with internalNotes masked) and is rejected on all mutations", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const admin = await t.signUp("admin@example.com");
  const viewer = await t.signUp("viewer@example.com");
  const extra = await t.signUp("extra@example.com");

  const org = await t.createOrg(owner.id, "Acme");
  await t.inviteMember(owner.id, org.id, admin.email, "admin");
  await t.inviteMember(admin.id, org.id, viewer.email, "viewer");

  const proj = await t.createProject(owner.id, org.id, "APP", "App");
  const issue = await t.createIssue(owner.id, proj.id, {
    title: "Public roadmap item",
    internalNotes: "Confidential budget",
  });
  const comment = await t.addComment(owner.id, issue.id, "Initial note");

  // Viewer can read snapshot, issue, comments, mentions
  const snap = await t.getOrgSnapshot(viewer.id, org.id);
  assert.equal(snap.totals.issues, 1);
  assert.equal(snap.projects[0].issues[0].internalNotes, null);
  assert.equal((await t.getIssue(viewer.id, issue.id)).internalNotes, null);
  assert.equal((await t.listComments(viewer.id, issue.id)).length, 1);
  assert.equal(await t.getUnreadMentions(viewer.id, org.id), 0);

  // Viewer rejected on EVERY write/mutation
  await assert.rejects(() => t.inviteMember(viewer.id, org.id, extra.email, "viewer"));
  await assert.rejects(() => t.createProject(viewer.id, org.id, "X", "Nope"));
  await assert.rejects(() => t.createLabel(viewer.id, proj.id, "nope", "#000"));
  await assert.rejects(() => t.createIssue(viewer.id, proj.id, { title: "Nope" }));
  await assert.rejects(() => t.updateIssue(viewer.id, issue.id, { status: "done" }));
  await assert.rejects(() => t.deleteIssue(viewer.id, issue.id));
  await assert.rejects(() => t.addComment(viewer.id, issue.id, "Nope"));
  await assert.rejects(() => t.toggleReaction(viewer.id, comment.id, "thumbs_up"));
});

test("v2: threaded comments maintain order and reject cross-issue parentCommentId", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const member = await t.signUp("member@example.com");
  const outsider = await t.signUp("outsider@example.com");

  const org = await t.createOrg(owner.id, "Acme");
  await t.inviteMember(owner.id, org.id, member.email, "member");
  const proj = await t.createProject(owner.id, org.id, "CORE", "Core");
  const i1 = await t.createIssue(owner.id, proj.id, { title: "Issue 1" });
  const i2 = await t.createIssue(owner.id, proj.id, { title: "Issue 2" });

  const c1 = await t.addComment(owner.id, i1.id, "Root comment");
  assert.equal(c1.parentCommentId, null);
  assert.equal(c1.authorEmail, "owner@example.com");

  const c2 = await t.addComment(member.id, i1.id, "Threaded reply", c1.id);
  assert.equal(c2.parentCommentId, c1.id);
  assert.equal(c2.authorEmail, "member@example.com");

  // Cross-issue parentCommentId must fail
  await assert.rejects(() => t.addComment(owner.id, i2.id, "Cross-issue reply", c1.id));
  // Outsider cannot comment or list
  await assert.rejects(() => t.addComment(outsider.id, i1.id, "Intrude"));
  await assert.rejects(() => t.listComments(outsider.id, i1.id));

  const list = await t.listComments(member.id, i1.id);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, c1.id);
  assert.equal(list[1].id, c2.id);
  assert.equal(list[1].parentCommentId, c1.id);
});

test("v2: @mentions deduplicate, notify viewers, ignore self/outsiders, mark read, and cascade on delete", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const member = await t.signUp("member@example.com");
  const viewer = await t.signUp("viewer@example.com");
  const outsider = await t.signUp("outsider@example.com");

  const org = await t.createOrg(owner.id, "Acme");
  await t.inviteMember(owner.id, org.id, member.email, "member");
  await t.inviteMember(owner.id, org.id, viewer.email, "viewer");

  const proj = await t.createProject(owner.id, org.id, "OPS", "Ops");
  const i1 = await t.createIssue(owner.id, proj.id, { title: "Incident 1" });
  const i2 = await t.createIssue(owner.id, proj.id, { title: "Incident 2" });

  // Duplicate mention of member + mention of viewer + self-mention + outsider mention
  await t.addComment(
    owner.id,
    i1.id,
    "Looping @member@example.com and @member@example.com plus @viewer@example.com @owner@example.com @outsider@example.com",
  );
  await t.addComment(owner.id, i2.id, "Also check this @member@example.com");

  assert.equal(await t.getUnreadMentions(owner.id, org.id), 0);
  assert.equal(await t.getUnreadMentions(member.id, org.id), 2);
  assert.equal(await t.getUnreadMentions(viewer.id, org.id), 1);
  await assert.rejects(() => t.getUnreadMentions(outsider.id, org.id));

  // Viewer marks their own mention on i1 read
  await t.markIssueMentionsRead(viewer.id, i1.id);
  assert.equal(await t.getUnreadMentions(viewer.id, org.id), 0);

  // Member marks i1 read -> drops from 2 to 1
  await t.markIssueMentionsRead(member.id, i1.id);
  assert.equal(await t.getUnreadMentions(member.id, org.id), 1);

  // Deleting i2 cascades unread mentions so member drops from 1 to 0
  await t.deleteIssue(owner.id, i2.id);
  assert.equal(await t.getUnreadMentions(member.id, org.id), 0);
});

test("v2: toggleReaction is idempotent per actor+emoji and reflects in listComments", async () => {
  const createTracker = await loadCreateTracker();
  const t = await createTracker();

  const owner = await t.signUp("owner@example.com");
  const member = await t.signUp("member@example.com");

  const org = await t.createOrg(owner.id, "Acme");
  await t.inviteMember(owner.id, org.id, member.email, "member");
  const proj = await t.createProject(owner.id, org.id, "UI", "UI");
  const issue = await t.createIssue(owner.id, proj.id, { title: "Polish" });
  const c = await t.addComment(owner.id, issue.id, "Shipped!");

  const r1 = await t.toggleReaction(owner.id, c.id, "rocket");
  assert.deepEqual(r1, { active: true, count: 1 });

  const r2 = await t.toggleReaction(member.id, c.id, "rocket");
  assert.deepEqual(r2, { active: true, count: 2 });

  let comments = await t.listComments(owner.id, issue.id);
  assert.deepEqual(comments[0].reactions, { rocket: 2 });

  // Owner toggles off -> count 1
  const r3 = await t.toggleReaction(owner.id, c.id, "rocket");
  assert.deepEqual(r3, { active: false, count: 1 });

  // Member toggles off -> count 0, omitted from reactions map
  const r4 = await t.toggleReaction(member.id, c.id, "rocket");
  assert.deepEqual(r4, { active: false, count: 0 });

  comments = await t.listComments(owner.id, issue.id);
  assert.deepEqual(comments[0].reactions, {});
});
