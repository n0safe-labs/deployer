# Freshness and challenge — the workflow questions its own work

Nothing stays true because it was true once. The daily audit asks four questions the rest of the loop cannot ask itself,
and reports; it never repairs.

## 1. Is the spec still the spec?

A ticket pins `RFD path @ date/status`. When the RFD's header moved (new date, new status, or the file is gone), the ticket
is stale: report `#<n> stale: RFD moved (<old> → <new>)`. Lane tickets (`RFD path: none: …`) have no RFD to go stale.

## 2. Was "done" actually done?

Every `verified` ticket older than 30 days gets its `### Proof` and `Verification commands` re-run on a fresh checkout of
`rewrite-v3` — one at a time, capped, read-only. The report says `#<n> holds` or `#<n> drifted: <command> failed: <first
error line>`. A drifted ticket is not retried, fixed or labelled by the audit; it only reports the drift. A human or a
chat turn then applies `needs-you` (never `needs-work` — the fix-round cycle ended at merge).

## 3. Is the task touching what it says it touches?

For every open PR the review is waiting on, check that the `Surface` label matches the changed paths: `ux` touches
`apps/dashboard` or `packages/ui`, `dx` touches `apps/cli`, `packages/cli`, `packages/setup`, `packages/deployer-config`,
`packages/configurator-protocol`, or is docs/scripts only. A PR whose paths contradict its label is reported as
`#<n> surface mismatch: labelled dx, touches apps/dashboard` — the gate it was reviewed under was the wrong one.

For every open ticket whose label matches no surface, say so; the bot should have applied one from the `Surface` line.

## 4. Which lane did we pick, and was it right?

Only tickets with a merged PR (state `verified`, or closed with a merged PR) whose `gh pr view <n> --json files` list is
readable are checked — an open ticket has no merged diff and nothing to compare.

- A ticket with `RFD path: none: chore|docs` whose merged PR touched any path outside docs (`docs/`, `*.md`, docs config)
  and scripts (`scripts/`, `*.sh`): report `#<n> re-lane: chore ticket touched <path>`.
- A ticket with a real `RFD path` whose merged PR touched docs only (every path under `docs/`, `*.md` or docs config):
  report `#<n> over-laned: RFD for a docs-only change`.

Both are path rules over the merged file list, not judgements about behaviour.

## The report

One comment on the owner's chat, not on each issue (that is notification spam). Nothing drifted says `nothing drifted`;
each finding is one line with the ticket or PR, the fact, and the one decision it needs. The audit never applies, removes
or edits a label (including `needs-you`), never re-runs a worker, and never closes anything.

## Why the audit questions the loop instead of the loop questioning itself

The agents inside the loop are the ones that chose the lane, the surface and the proof. Asking them to also judge whether
those choices still hold is asking the author to grade their own paper. A separate, read-only pass that only looks at
artifacts — labels, headers, paths, command exit codes — cannot be talked into agreeing.
