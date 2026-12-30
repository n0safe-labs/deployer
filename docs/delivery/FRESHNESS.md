# Freshness and challenge — the workflow questions its own work

Nothing stays true because it was true once. Once a day the audit asks four questions the rest of the loop cannot ask
itself, and reports; it never repairs.

## 1. Is the spec still the spec?

A ticket pins `RFD path @ date/status`. When the RFD's header moved (new date, new status, or the file is gone), the ticket
is stale: report `#<n> stale: RFD moved (<old> → <new>)`. Lane tickets (`RFD path: none: …`) have no RFD to go stale.

## 2. Was "done" actually done?

Every `verified` ticket older than 30 days gets its `### Proof` and `Verification commands` re-run on a fresh checkout of
`rewrite-v3` — one at a time, capped, read-only. The report says `#<n> holds` or `#<n> drifted: <command> failed: <first
error line>`. A drifted ticket is not retried or fixed by the audit; the owner decides (another ticket, or `needs-you`).

## 3. Is the task touching what it says it touches?

For every open PR the review is waiting on, check that the `Surface` label matches the changed paths: `ux` touches
`apps/dashboard` or `packages/ui`, `dx` touches `apps/cli`, `packages/cli`, `packages/setup`, `packages/deployer-config`,
`packages/configurator-protocol`, or is docs/scripts only. A PR whose paths contradict its label is reported as
`#<n> surface mismatch: labelled dx, touches apps/dashboard` — the gate it was reviewed under was the wrong one.

For every open ticket whose label matches no surface, say so; the bot should have applied one from the `Surface` line.

## 4. Which lane did we pick, and was it right?

For every open ticket without an RFD (`RFD path: none: …`) whose diff (once merged) touches non-docs, non-script code, the
lane was wrong: report `#<n> re-lane: chore ticket touched <path>`. A ticket with an RFD that changed no behaviour and
moved no module is the opposite: `#<n> over-laned: RFD for a chore`.

## The report

One comment on the owner's chat, not on each issue (that is notification spam). Nothing drifted says `nothing drifted`;
each finding is one line with the ticket or PR, the fact, and the one decision it needs. The audit never applies, removes
or edits a label, never re-runs a worker, and never closes anything.

## Why the audit questions the loop instead of the loop questioning itself

The agents inside the loop are the ones that chose the lane, the surface and the proof. Asking them to also judge whether
those choices still hold is asking the author to grade their own paper. A separate, read-only pass that only looks at
artifacts — labels, headers, paths, command exit codes — cannot be talked into agreeing.
