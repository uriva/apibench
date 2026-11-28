import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const workspaceDir = process.env.WORKSPACE_DIR;
if (!workspaceDir) throw new Error("WORKSPACE_DIR env var is required");

const mod = await import(pathToFileURL(resolve(workspaceDir, "src/board.ts")).href);
const { createBoard } = mod;

test("v2: viewer role can read tasks/comments but cannot mutate or comment", async () => {
  const board = await createBoard();
  const alice = await board.signUp("alice@example.com");
  const viewer = await board.signUp("viewer@example.com");
  const carol = await board.signUp("carol@example.com");

  const ws = await board.createWorkspace(alice.id, "Design");
  await board.inviteMember(alice.id, ws.id, viewer.email, "viewer");

  const task = await board.createTask(alice.id, ws.id, "Review mockups");
  await board.addComment(alice.id, task.id, `Looping in @${viewer.email}`);

  const state = await board.listTasks(viewer.id, ws.id);
  assert.equal(state.tasks.length, 1);
  const comments = await board.listComments(viewer.id, task.id);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].authorEmail, "alice@example.com");

  await assert.rejects(() => board.createTask(viewer.id, ws.id, "Nope"));
  await assert.rejects(() => board.moveTask(viewer.id, task.id, "done"));
  await assert.rejects(() => board.deleteTask(viewer.id, task.id));
  await assert.rejects(() => board.addComment(viewer.id, task.id, "Should fail"));
  await assert.rejects(() => board.inviteMember(viewer.id, ws.id, carol.email, "viewer"));
});

test("v2: @mentions increment unread count, deduplicate, clear on read, and clean up on delete", async () => {
  const board = await createBoard();
  const alice = await board.signUp("alice@example.com");
  const bob = await board.signUp("bob@example.com");
  const outsider = await board.signUp("outsider@example.com");

  const ws = await board.createWorkspace(alice.id, "Eng");
  await board.inviteMember(alice.id, ws.id, bob.email, "member");

  const t1 = await board.createTask(alice.id, ws.id, "Ship v2");
  const t2 = await board.createTask(alice.id, ws.id, "Clean up");

  assert.equal(await board.getUnreadMentions(bob.id, ws.id), 0);

  // Duplicate mention in one comment + self-mention + outsider mention
  await board.addComment(
    alice.id,
    t1.id,
    `Hey @${bob.email} and @${bob.email} cc @${alice.email} @${outsider.email}`,
  );
  await board.addComment(alice.id, t2.id, `@${bob.email} check this too`);

  assert.equal(await board.getUnreadMentions(bob.id, ws.id), 2);
  assert.equal(await board.getUnreadMentions(alice.id, ws.id), 0);
  await assert.rejects(() => board.getUnreadMentions(outsider.id, ws.id));
  await assert.rejects(() => board.listComments(outsider.id, t1.id));

  await board.markTaskMentionsRead(bob.id, t1.id);
  assert.equal(await board.getUnreadMentions(bob.id, ws.id), 1);

  // Deleting t2 removes remaining unread mention on t2
  await board.deleteTask(alice.id, t2.id);
  assert.equal(await board.getUnreadMentions(bob.id, ws.id), 0);
});
