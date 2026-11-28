# Stage 2b: Bugfix (Planted Regressions)

Two bugs were reported in this v1 `src/board.ts` codebase:

1. **Authorization leak on task moves**: A signed-in user who is NOT a member of
   a workspace can still call `moveTask` on a task inside that workspace without
   receiving an error, mutating its status.
2. **Invite role escalation & inaccurate `done` count**: A regular workspace
   `member` (not `owner`) is able to call `inviteMember` and add new users, AND
   `listTasks` reports incorrect `counts.done` after tasks are moved into `"done"`.

Investigate the codebase, fix the root causes cleanly, and verify that all v1
behaviors and permission invariants hold.
