# Agent Delivery Workflow — GitHub labels as the state machine

> **Date:** 2026-12-28
> **Status:** Normative. The GitHub issue is the ticket; the labels are the state; the RFD is the design.
> **Scope:** label taxonomy, allowed transitions, actors, dispatch automations, WIP limits, verification protocol, UX/DX/reorg gates
> **Branch:** n/a (docs only)

One loop, no side channels: RFD → epic → tickets → worker → PR → bot review → merge → verifier → `verified`. A human
seeds the loop; Orca automations run everything after. There is no external database, no Project board, and no second
tracker.

## 1. Labels

The label table is the single taxonomy: `16` labels, no aliases, no free-form state labels. `scripts/delivery/sync-labels.sh`
creates or updates them from `.github/labels.yml`.

| Label | Color | Meaning |
| --- | --- | --- |
| `epic` | `#4C1D95` | Bundle of tickets shipped behind one RFD; progress is verified tickets over total. |
| `ticket` | `#0075CA` | One shippable unit with numbered acceptance criteria and exact verification commands. |
| `rfd` | `#7C3AED` | Request for discussion. The RFD owns the design; humans apply this label. |
| `spec-ready` | `#1A7F37` | Human-approved spec. The bot may dispatch a worker. |
| `in-progress` | `#FBCA04` | A worker owns this ticket in its own worktree. |
| `needs-review` | `#1D76DB` | Round verdict is clean; the PR waits on the owner. |
| `needs-work` | `#D93F0B` | Review found gaps. Fix round, maximum two. |
| `verified` | `#0E8A16` | Verifier re-ran the commands and every acceptance line has evidence. |
| `blocked` | `#000000` | Cannot proceed. The comment names the blocker and what clears it. |
| `needs-you` | `#B60205` | A human decision is required. Automation stops here. |
| `ux` | `#D876E3` | Touches `apps/dashboard` or `packages/ui`. |
| `dx` | `#00B8D9` | Touches `apps/cli`, `packages/cli`, `packages/setup`, `packages/deployer-config`, `packages/configurator-protocol`. |
| `reorg` | `#FB8500` | Moves modules or seams. No behaviour change. |
| `no-ci` | `#6A737D` | Skip CI for this issue or PR. Docs-only or deliberate. |
| `auto-merge` | `#0E8A16` | Owner consent for the merge gate to squash-merge this PR once every check passes. |
| `trivial` | `#E4E669` | One-line edit the owner named; the bot opens the PR directly, the owner merges. |

`epic` and `ticket` are issue kinds. `rfd`, `ux`, `dx`, `reorg`, `no-ci`, `auto-merge` and `trivial` are descriptors. The six state
labels are `spec-ready`, `in-progress`, `needs-review`, `needs-work`, `verified`, plus the two overlays `blocked` and
`needs-you`. After `spec-ready`, exactly one state label is present on a ticket; overlays sit on top without replacing it. A freshly filed ticket carries none until the owner applies `spec-ready`, which is why the drift audit only reports a zero-state ticket older than 7 days.

`auto-merge` is the one descriptor with teeth: it is the only way a PR is merged without the owner pressing merge, it is
applied by a human only, and the merge gate re-checks every condition itself rather than trusting the label (WORKFLOW §4).

## 2. Transitions

These are the only edges. Anything else is drift — the daily audit names it, nothing silently repairs it.

| From | To | Applied by | Trigger |
| --- | --- | --- | --- |
| `spec-ready` | `in-progress` | bot | a free worker slot; worktree cut |
| `in-progress` | `needs-review` | bot | the ticket's PR is open and CI is green |
| `needs-review` | `needs-work` | bot | review or CI findings, round 1 or 2 |
| `needs-review` | `verified` | bot | PR merged and the verifier evidenced every acceptance line |
| `needs-work` | `in-progress` | bot | the fix round starts; only rounds 1 and 2 |
| any state | `+blocked` | bot or human | the comment names the blocker and what clears it |
| any state | `+needs-you` | bot or human | a decision only a human can make; automation stops |

- `needs-work → in-progress` is the only backward edge, and it is the fix round. Round 3 does not exist: the bot applies
  `needs-you` and posts the unresolved findings.
- `blocked` and `needs-you` are overlays. They keep the underlying state label, so clearing the overlay restores the
  state without a new transition. Only a human clears either one.
- A human may set `spec-ready` on any open ticket. The bot never applies `spec-ready` or `rfd`.
- Closing an issue is not a transition. A closed ticket that is not `verified` is a cancelled ticket, and the epic
  progress denominator is corrected by a human decision, not by editing the line.

## 3. Actors

| Actor | May | May not |
| --- | --- | --- |
| **Human** | write RFDs and ADRs; apply `rfd`, `spec-ready` and `auto-merge`; clear `blocked` and `needs-you`, in GitHub or by answering the bot in chat; edit scope when the decision changes it; review PRs; merge | move tickets through the bot's edges by hand; hand-edit epic progress |
| **Bot** (chat and automations) | apply every label except `rfd`, `spec-ready` and `auto-merge`; create worktrees and branches; dispatch workers on a chat request as well as on `spec-ready`; clear `needs-you`/`blocked` only on the owner's explicit chat answer, quoting it; post review comments; merge only when `auto-merge` is present or the owner asked in chat, and the merge gate's seven conditions hold; write the epic progress line | apply `rfd`, `spec-ready` or `auto-merge`; invent scope; edit an RFD; merge outside the gate |
| **Worker** (one ticket) | read its ticket and RFD; write only inside its own worktree; run commands; commit and push its own branch; open one PR | apply or remove labels; edit issues; close or reopen; approve; merge; change PR state after opening it; write outside its worktree; push to a base branch; force-push without `--force-with-lease` |

A worker that cannot finish inside its ticket stops and reports. It does not widen scope, touch the main checkout, or
fix another worktree.

## 4. Dispatch

Seven automations, each one file in `docs/delivery/automations/`. `scripts/delivery/wire-automations.sh` creates or
updates them by name, so the prompt text lives in this repo and never only in Orca state.

| GitHub event | Automation | Effect |
| --- | --- | --- |
| issue comment | `deployer: issue comments` | only issues, only the owner's comment, only under `needs-you` or `blocked`: quote the answer, clear the overlay, dispatch if the ticket is complete, otherwise say what happens next. PR comments belong to the per-PR watch. |
| issue opened | `deployer: issue triage` | intake gate: form complete and the RFD exists on `rewrite-v3`; missing fields → one comment + `needs-you`. A bug report without a reproduction gets the four questions. No label changes beyond `ticket` on an obvious ticket. |
| `spec-ready` applied | `deployer: spec dispatch` | epic → one sub-issue per ticket-plan line, each `ticket`, never `spec-ready`. Ticket → capacity check (3 active per epic), one worker in a new top-level worktree on `ticket/<n>-<slug>`, `in-progress`, receipt comment. Then the run **waits for the worker, reviews the PR itself and arms the per-PR watch** (§9). |
| `pr_ready`, `review_requested` | `deployer: PR review` | round counting against `Round N of 2`; findings → `needs-work`, clean → `needs-review`, round 3 → `needs-you`; `ux` / `dx` / `reorg` gate checklists are blocking. |
| `ci_failed` | `deployer: CI babysit` | one fix attempt per commit on the PR's own branch; infrastructure or foreign-branch failures are reported, never patched. |
| `pr_merged` | `deployer: ticket verify` | verifier on the **merged commit**: every acceptance line needs evidence, gates re-checked, `RFD version` still matching, `verified` or `needs-you`, epic `Progress:` recomputed. |
| daily 09:15 | `deployer: label drift audit` | reports label sets that are not a legal edge of §2, `in-progress` stalls over 24h, an epic above 3 workers, a stale `RFD version`, an open PR with no `Closes #<n>`, and an open PR with no armed watch. Never repairs, never labels. |

Two things are procedures rather than automations, because Orca refuses to watch them repo-wide:

- **`docs/delivery/procedures/pr-watch.md`** — armed per pull request by `spec dispatch` and re-armed by every babysitter run.
  `pr_conflicted` and `ci_passed` are per-pull-request events: Orca refuses them without `subject=<owner/repo#n>`, and
  `ci_finished` / `workflow_finished` need a specific PR or run. So the watch is the only actor that sees a conflict or a
  green-CI transition on a worker's PR. (`comment`, `review`, `review_comment`, `pr_closed` and `pr_pushed` do work
  repo-wide — `deployer: issue comments` uses that, and deliberately ignores PRs so these two never both answer.)
- **`docs/delivery/procedures/merge-gate.md`** — the seven conditions, run by that watch when `auto-merge` is present, or by the bot when
  the owner says "merge #n". `ci_passed` is also per-PR only, which is why the merge decision rides on the watch instead of
  an event.

A PR with no armed watch is drift: conflicts, red CI and review comments on it reach nobody. The audit reports it.

`needs-you` is not an automation. Nothing consumes it, nothing dispatches around it, and only a human clears it.

The bot dispatches from chat as well as from `spec-ready`. Both paths share one contract: the issue is the lock, one
active worker per ticket, and a path that finds the state already correct does nothing.

## 5. Capacity

- **2–3 workers per epic**, never more. `spec dispatch` checks the count and waits at the cap.
- **One worktree per ticket**, one branch per worktree, one ticket per worker. No shared checkouts.
- **Max 2 review→fix rounds.** Round 3 becomes `needs-you` with the findings attached.

## 6. Verification

1. The verifier runs on the **merged commit**, not the PR head. A rebase or a merge commit changes the tree; the PR
   head is not evidence.
2. It re-runs the ticket's **Verification commands** verbatim, from the repo root, and keeps the output.
3. It answers **each numbered acceptance line** with evidence: command output, or `file:line` plus the line's content.
   "Looks right" is not evidence.
4. Every line evidenced → `verified`. Any gap → `needs-you` naming the missing line and what was observed.
5. Post-merge gaps do not reopen the fix-round cycle; the cycle ended at merge.
6. **A merged PR is not a done ticket.** Only `verified` counts as done.
7. `verified` is re-checked weekly: `.github/workflows/reverify-tickets.yml` (Mondays, and on `workflow_dispatch`)
   runs `scripts/delivery/reverify-tickets.sh`, which re-executes the Verification commands of each `verified` ticket
   not updated in 30+ days, at most 5 per run. All pass → one comment `re-verified <date>`, the label stays. A command
   fails → `needs-you` plus one comment naming that command and its first error line. No `Verification commands` →
   `skipped: no commands`. `scripts/delivery/reverify-tickets.sh --dry-run` lists the candidates and starts nothing;
   `--limit <k>` changes the cap. This re-checks the commands only, not the acceptance evidence.

## 7. Epic progress

`Progress: <verified tickets>/<total tickets>` — computed from the epic's sub-issues, never hand-edited. The bot writes
the line; the denominator is the ticket plan as filed. Only `verified` is in the numerator.

## 8. Gates

A ticket whose surface matches a gate cannot merge without its checklist. The verifier re-checks the checklist and
cites it in the evidence.

**UX gate**

- [ ] Every RFD state present in diff (empty, loading, error, partial, success)
- [ ] Design tokens only (no raw hex/px)
- [ ] Keyboard path works
- [ ] Copy matches RFD
- [ ] Before/after screenshots attached

**DX gate**

- [ ] `--help` updated
- [ ] Error messages name cause + next command
- [ ] First-run path works from clean checkout
- [ ] Docs page updated

**Reorg gate**

- [ ] One seam per PR
- [ ] No behavior change
- [ ] `.quality-baseline.json` unchanged or smaller
- [ ] Codemod repo-wide or not at all

## 9. The automation boundary

Orca automations **do not fire on the bot's own GitHub actions**. A label the bot applies, a comment it posts or a PR it
opens produces no event the automations can consume. So a human applies `spec-ready` (and `rfd` when discussion is
wanted), and the bot does everything after that. Do not design a step that depends on the bot re-triggering itself.

Events that still fire for bot-authored work: anything produced by a third party. GitHub Actions runs checks on the
worker's push, so `ci_failed`, `ci_passed` and `workflow_finished` arrive normally — that is why CI babysit and the merge
gate are reliable. A merge performed through the API does emit `pr_merged` (it is a GitHub state change, not a push), so
the verifier fires after the merge gate.

The one place the boundary bites is the worker's PR itself: pushed with the owner's credentials, its `pr_opened`, `pr_ready`
stay silent. `deployer: spec dispatch` closes that gap by waiting for its worker and reviewing the PR in the same run. That
is also why `deployer: PR review` is keyed on `review_requested` and `pr_ready` (human gestures) and not on `pr_pushed`.

## 10. Knowledge base

Decisions land in `docs/architecture-design/` as an RFD (or ADR) merged by PR. No parallel wiki, no vector store, no
Notion page. If a decision is not in that folder, it does not exist for the next agent. The rules for who writes what, and
what a worker may read, are in [`KNOWLEDGE.md`](KNOWLEDGE.md).

## 11. Pilot

Everything the owner says to the bot — "design X", "split it", "rebase #52", "status", "verify #52" — maps to a fixed
procedure in [`BOT.md`](BOT.md). The bot never invents a workflow at runtime: an unmapped request is a question, and a
feature becomes work only through an RFD.

## 12. Consistency check

`bun run check:delivery` (CI) asserts that the taxonomy in `.github/labels.yml`, the headings in `.github/ISSUE_TEMPLATE/`,
the CLI bodies in `docs/delivery/templates/`, and the automations named in `docs/delivery/automations/` still agree.
`scripts/delivery/self-check.sh --live` additionally compares them against the real GitHub labels and the wired Orca
automations. Drift in the definition of the system is a failing check, not a matter of memory.

## 13. Lanes

Not every request deserves a feature pipeline. The bot infers a lane from the request itself — feature/bug/refactor, docs-only, chore, question, trivial — says which one in one line, and the lane decides what exists: an RFD, a ticket, both, or one PR. The rules are in [`LANES.md`](LANES.md); `RFD path: none: chore|docs` is how a ticket without an RFD passes the intake gate.
