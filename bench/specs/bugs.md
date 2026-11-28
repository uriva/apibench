# Stage 4: Cross-Cutting Bugfix on Mature v2 Codebase

Four production regressions have been reported against the existing v2
`src/tracker.ts` codebase. Reproduce, diagnose, and fix all four without
breaking any existing v1 or v2 functionality.

## Reported Symptoms

1. **Field-level privacy leak (`internalNotes`)**: Regular `"member"` and
   `"viewer"` users are seeing non-null `internalNotes` when reading issues via
   `getIssue` or `getOrgSnapshot`. `internalNotes` must ONLY be visible to
   `"owner"` and `"admin"` roles and returned as `null` for `"member"` and
   `"viewer"`.
2. **Role privilege escalation in `inviteMember`**: Non-owners are able to
   bypass the role hierarchy — specifically, an `"admin"` can invite another
   `"admin"`, or a `"member"` can invite a `"viewer"`. Restore the exact rule:
   only `"owner"` may invite `"admin"`; `"admin"` may invite `"member"` or
   `"viewer"` only; `"member"` and `"viewer"` may not invite anyone.
3. **Cross-project / cross-issue integrity bypass**: Attaching a label from
   Project B onto an issue in Project A (via `createIssue` or `updateIssue`),
   or posting a comment with a `parentCommentId` belonging to a different issue,
   is succeeding instead of throwing an Error. Both cross-boundary references
   must be rejected.
4. **Stale unread mention counts & broken reaction toggle**:
   - Deleting an issue via `deleteIssue` leaves stale unread mentions behind so
     `getUnreadMentions` still counts mentions from the deleted issue.
   - Calling `toggleReaction` a second time with the same `(actorId, commentId,
     emoji)` fails to remove the reaction (count stays inflated or `active` does
     not flip back to `false`).

Diagnose the root causes in `src/`, fix all four issues cleanly, and verify both
the fixes and existing v1/v2 behavior before finishing.
