import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const workspaceDir = process.env.WORKSPACE_DIR;
if (!workspaceDir) throw new Error("WORKSPACE_DIR env var is required");

const mod = await import(pathToFileURL(resolve(workspaceDir, "src/board.ts")).href);
const { createBoard } = mod;

test("bug1: non-member cannot move a task in another workspace", async () => {
  const board = await createBoard();
  const alice = await board.signUp("alice@example.com");
  const mallory = await board.signUp("mallory@example.com");

  const ws = await board.createWorkspace(alice.id, "Private");
  const task = await board.createTask(alice.id, ws.id, "Protected task");

  await assert.rejects(() => board.moveTask(mallory.id, task.id, "done"));
  const state = await board.listTasks(alice.id, ws.id);
  assert.equal(state.tasks[0].status, "todo");
});

test("bug2: member cannot invite others and done count stays accurate", async () => {
  const board = await createBoard();
  const alice = await board.signUp("alice@example.com");
  const bob = await board.signUp("bob@example.com");
  const carol = await board.signUp("carol@example.com");

  const ws = await board.createWorkspace(alice.id, "Team");
  await board.inviteMember(alice.id, ws.id, bob.email, "member");

  await assert.rejects(() => board.inviteMember(bob.id, ws.id, carol.email, "member"));

  const t1 = await board.createTask(alice.id, ws.id, "Finish release");
  const t2 = await board.createTask(alice.id, ws.id, "Verify counts");
  await board.moveTask(alice.id, t1.id, "done");
  await board.moveTask(bob.id, t2.id, "done");

  const state = await board.listTasks(alice.id, ws.id);
  assert.deepEqual(state.counts, { todo: 0, doing: 0, done: 2 });
});
