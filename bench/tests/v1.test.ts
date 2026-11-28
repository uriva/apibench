import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const workspaceDir = process.env.WORKSPACE_DIR;
if (!workspaceDir) throw new Error("WORKSPACE_DIR env var is required");

const mod = await import(pathToFileURL(resolve(workspaceDir, "src/board.ts")).href);
const { createBoard } = mod;

test("v1: full CRUD lifecycle, column counts, and member access", async () => {
  const board = await createBoard();
  const alice = await board.signUp("alice@example.com");
  const bob = await board.signUp("bob@example.com");

  assert.equal(alice.email, "alice@example.com");
  assert.notEqual(alice.id, bob.id);

  // Idempotent signUp
  const aliceAgain = await board.signUp("alice@example.com");
  assert.equal(aliceAgain.id, alice.id);

  const ws = await board.createWorkspace(alice.id, "Core");
  await board.inviteMember(alice.id, ws.id, bob.email, "member");

  const t1 = await board.createTask(alice.id, ws.id, "Write schema");
  const t2 = await board.createTask(bob.id, ws.id, "Add perms");
  assert.equal(t1.status, "todo");

  let state = await board.listTasks(bob.id, ws.id);
  assert.equal(state.tasks.length, 2);
  assert.deepEqual(state.counts, { todo: 2, doing: 0, done: 0 });

  await board.moveTask(bob.id, t1.id, "doing");
  await board.moveTask(alice.id, t2.id, "done");

  state = await board.listTasks(alice.id, ws.id);
  assert.deepEqual(state.counts, { todo: 0, doing: 1, done: 1 });

  await board.deleteTask(bob.id, t1.id);
  state = await board.listTasks(alice.id, ws.id);
  assert.equal(state.tasks.length, 1);
  assert.deepEqual(state.counts, { todo: 0, doing: 0, done: 1 });
});

test("v1: non-members are blocked from reading and mutating workspace tasks", async () => {
  const board = await createBoard();
  const alice = await board.signUp("alice@example.com");
  const mallory = await board.signUp("mallory@example.com");

  const ws = await board.createWorkspace(alice.id, "Private");
  const t1 = await board.createTask(alice.id, ws.id, "Secret task");

  await assert.rejects(() => board.listTasks(mallory.id, ws.id));
  await assert.rejects(() => board.createTask(mallory.id, ws.id, "Injected"));
  await assert.rejects(() => board.moveTask(mallory.id, t1.id, "done"));
  await assert.rejects(() => board.deleteTask(mallory.id, t1.id));

  const state = await board.listTasks(alice.id, ws.id);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].status, "todo");
});

test("v1: only owners can invite members, and workspaces stay isolated", async () => {
  const board = await createBoard();
  const alice = await board.signUp("alice@example.com");
  const bob = await board.signUp("bob@example.com");
  const carol = await board.signUp("carol@example.com");

  const ws1 = await board.createWorkspace(alice.id, "Alpha");
  const ws2 = await board.createWorkspace(alice.id, "Beta");
  await board.inviteMember(alice.id, ws1.id, bob.email, "member");

  // Regular member cannot invite
  await assert.rejects(() => board.inviteMember(bob.id, ws1.id, carol.email, "member"));
  // Unknown email rejected
  await assert.rejects(() => board.inviteMember(alice.id, ws1.id, "nobody@example.com", "member"));

  await board.createTask(alice.id, ws1.id, "Alpha task");
  await board.createTask(alice.id, ws2.id, "Beta task");

  const alpha = await board.listTasks(bob.id, ws1.id);
  assert.equal(alpha.tasks.length, 1);
  assert.equal(alpha.tasks[0].title, "Alpha task");
  await assert.rejects(() => board.listTasks(bob.id, ws2.id));
});
