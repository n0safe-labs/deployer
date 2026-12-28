# Agent Delivery Workflow — GitHub labels as the state machine

> **Date:** 2026-12-28
> **Status:** Normative. The GitHub issue is the ticket; the labels are the state; the RFD is the design.
> **Scope:** label taxonomy, allowed transitions, actors, dispatch automations, WIP limits, verification protocol, UX/DX/reorg gates
> **Branch:** n/a (docs only)

One loop, no side channels: RFD → epic → tickets → worker → PR → bot review → merge → verifier → `verified`. A human
seeds the loop; Orca automations run everything after. There is no external database, no Project board, and no second
tracker.

## 1. Labels

The label table is the single taxonomy: `14` labels, no aliases, no free-form state labels. `scripts/delivery/sync-labels.sh`
creates or updates them from `.github/labels.yml`.

| Label | Color | Meaning |
| --- | --- | --- |
| `epic` | `#4C1D95` | Bundle of tickets shipped behind one RFD; progress is verified tickets over total. |
| `ticket` | `#0075CA` | One shippable unit with numbered acceptance criteria and exact verification commands. |
| `rfd` | `#7C3AED` | Request for discussion. The RFD owns the design; humans apply this label. |
| `spec-ready` | `#1A7F37` | Human-approved spec. The bot may dispatch a worker. |
| `in-progress` | `#FBCA04` | A worker owns this ticket in its own worktree. |
| `needs-review` | `#1D76DB` | A PR is open and the bot is reviewing it. |
| `needs-work` | `#D93F0B` | Review found gaps. Fix round, maximum two. |
| `verified` | `#0E8A16` | Verifier re-ran the commands and every acceptance line has evidence. |
| `blocked` | `#000000` | Cannot proceed. The comment names the blocker and what clears it. |
| `needs-you` | `#B60205` | A human decision is required. Automation stops here. |
| `ux` | `#D876E3` | Touches `apps/dashboard` or `packages/ui`. |
| `dx` | `#00B8D9` | Touches `apps/cli`, `packages/cli`, `packages/setup`, `packages/deployer-config` or `packages/configurator-protocol`. |
| `reorg` | `#FB8500` | Moves modules or seams. No behaviour change. |
| `no-ci` | `#6A737D` | Skip CI for this issue or PR. Docs-only or deliberate. |

`epic` and `ticket` are issue kinds. `rfd`, `ux`, `dx`, `reorg` and `no-ci` are descriptors. The six state labels are
`spec-ready`, `in-progress`, `needs-review`, `needs-work`, `verified`, plus the two overlays `blocked` and `needs-you`.
Exactly one state label is present on a ticket; overlays sit on top without replacing it.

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
| **Human** | write RFDs and ADRs; apply `rfd` and `spec-ready`; clear `blocked` and `needs-you`; edit scope when the decision changes it; review PRs; merge as the watcher | move tickets through the bot's edges by hand; hand-edit epic progress |
| **Bot** (Orca automations) | apply every label except `rfd` and `spec-ready`; create worktrees and branches; dispatch workers; post review comments; merge green PRs; write the epic progress line | apply `rfd` or `spec-ready`; invent scope; edit an RFD |
| **Worker** (one ticket) | read its ticket and RFD; write only inside its own worktree; run commands; commit and push its own branch; open one PR | apply or remove labels; edit issues; close or reopen; approve; merge; change PR state after opening it; write outside its worktree; push to a base branch |

A worker that cannot finish inside its ticket stops and reports. It does not widen scope, touch the main checkout, or
fix another worktree.

## 4. Dispatch

Six automations, each one file in `docs/delivery/automations/`. `scripts/delivery/wire-automations.sh` creates or
updates them by name, so the prompt text lives in this repo and never only in Orca state.

| GitHub event | Automation | Effect |
| --- | --- | --- |
| issue opened | `deployer: issue triage` | intake gate: form complete and the RFD exists on `rewrite-v3`; missing fields → one comment + `needs-you`. A bug report without a reproduction gets the four questions. No label changes beyond `ticket` on an obvious ticket. |
| `spec-ready` applied | `deployer: spec dispatch` | epic → one sub-issue per ticket-plan line, each `ticket`, never `spec-ready`. Ticket → capacity check (3 active per epic), one worker in a new top-level worktree on `ticket/<n>-<slug>`, `in-progress`, receipt comment. Then the run **waits for the worker and reviews the PR itself** (see §9). |
| `pr_ready`, `review_requested` | `deployer: PR review` | round counting against `Round N of 2`; findings → `needs-work`, clean → `needs-review`, round 3 → `needs-you`; `ux` / `dx` / `reorg` gate checklists are blocking. |
| `ci_failed` | `deployer: CI babysit` | one fix attempt per commit on the PR's own branch; infrastructure or foreign-branch failures are reported, never patched. |
| `pr_merged` | `deployer: ticket verify` | verifier on the **merged commit**: every acceptance line needs evidence, gates re-checked, `verified` or `needs-you`, epic `Progress:` recomputed. |
| daily 09:15 | `deployer: label drift audit` | reports label sets that are not a legal edge of §2, plus `in-progress` stalls over 24h and an epic above 3 workers. Never repairs, never labels. |

`needs-you` is not an automation. Nothing consumes it, nothing dispatches around it, and only a human clears it.

## 5. Capacity

- **2–3 workers per epic**, never more. `dispatch-ticket` checks the count and waits at the cap.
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

The one place this bites is the worker's PR: the worker pushes and opens it with the owner's credentials, so `pr_opened`,
`pr_ready` and `ci_passed` stay silent. `deployer: spec dispatch` closes the gap by waiting for its worker and reviewing
the PR in the same run. Every later push, review comment or CI failure is again a bot action unless a human made it — that
is why `deployer: PR review` is keyed on `review_requested` and `pr_ready` (human gestures) and not on `pr_pushed`.

## 10. Knowledge base

Decisions land in `docs/architecture-design/` as an RFD (or ADR) merged by PR. No parallel wiki, no vector store, no
Notion page. If a decision is not in that folder, it does not exist for the next agent.
