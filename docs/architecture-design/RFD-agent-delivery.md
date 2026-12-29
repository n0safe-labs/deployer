# RFD-001 — Agent delivery loop: conversation to verified ticket

> **Date:** 2026-12-29
> **Status:** Accepted
> **Scope:** How a sentence in chat becomes an RFD, an epic, tickets, PRs, review rounds and a verified ticket without a second tracker
> **Branch:** n/a (docs only)

## 1. Problem / who hurts / today's workaround

- **Problem:** Features and reorganizations are decided in chat, and nothing durable records what was agreed, what is
  in flight, or whether the shipped code still matches the decision. The same intent is restated per conversation, per
  PR and per review.
- **Who hurts:** the owner, at the moment a PR arrives: there is no artifact to check it against except the chat scroll,
  so review argues about scope instead of evidence.
- **Today's workaround:** describe the feature again to the implementer, open an issue by hand if there is time, review
  by reading the diff, and hope the next person finds the same reasoning.

## 2. Flow (max 5 steps)

1. The owner says "design X" or "reorganize Y" in chat; the bot interviews (≤6 questions) and opens an RFD PR.
2. The owner merges the RFD; the bot files an epic and one sub-issue per ticket-plan line.
3. The owner applies `spec-ready` to a ticket; the bot cuts a worktree, starts one worker and reviews the PR it opens.
4. Review findings repeat at most twice (`needs-work`): a fix round, then `needs-you`.
5. The owner merges (or `auto-merge` lets the watch do it); the verifier re-runs the ticket's commands on the merged
   commit and marks `verified` with evidence, or `needs-you` with the gap.

## 3. States

| State | What the user sees | Exit |
| --- | --- | --- |
| Empty | No issue yet: the chat answer names the RFD path it will create | the RFD PR exists |
| Loading | `in-progress` with the dispatch receipt (dispatch id, worktree, branch) | the PR is open |
| Error | `needs-you` plus the one decision required, or the worker's own stop reason | the owner answers |
| Partial | `needs-work` with `Round N of 2` and the blocking findings | the worker pushes a fix |
| Success | `verified` plus an evidence line per acceptance item and `Progress:` on the epic | the epic's next ticket |

## 4. Copy

| Location | Exact string |
| --- | --- |
| dispatch receipt | `dispatched #<n> · dispatch <id> · worktree ticket-<n> · branch ticket/<n>-<slug>` |
| capacity hold | `Capacity: <k>/3 active; dispatched on the next free slot.` |
| review verdict | `Round <n> of 2 · clean` or `Round <n> of 2 · blocking` |
| round limit | `Round 3 does not exist: apply needs-you with the unresolved findings.` |
| verifier pass | `verified: <k>/<k> acceptance items evidenced` |
| verifier gap | `needs-you: item <i> unevidenced — observed <what> instead` |
| refused runner | `refused runner is not a failure: run conclusion <success>` (internal only; not posted) |

## 5. A11y

n/a — no user-facing surface. The only screens are GitHub issues, PRs and chat, whose accessibility is GitHub's.

## 6. DX

- **Commands:** `scripts/delivery/self-check.sh [--live] [--bot]`, `scripts/delivery/sync-labels.sh [-R repo]`,
  `scripts/delivery/wire-automations.sh [-n] [-b bot]`, `bun run check:delivery`.
- **Error messages:** each names the file and the fix — e.g. `@n0safe-labs/<pkg> is private. Open …/settings and set
  Change package visibility -> Public.`
- **Time-to-first-success:** a clean checkout runs `bun run check:delivery` in under two seconds; wiring the six
  automations to a fresh bot takes one command.
- **Docs touched:** `docs/delivery/{WORKFLOW,BOT,KNOWLEDGE}.md`, `docs/delivery/automations/*`,
  `docs/delivery/procedures/*`, `docs/architecture-design/README.md`.

## 7. Reorg

- **Modules moved:** none — the loop adds `docs/delivery/` and `scripts/delivery/`, and keeps the code tree untouched.
- **Seams:** one new seam, the label state machine: chat, GitHub and workers meet only through labels, issue bodies and
  PR comments. Removing it would put agent state back in a database.
- **Dependency edges broken:** none. Scripts depend only on `sh`, `gh` and `orca`; the repo depends on no new package.

## 8. Tickets

- [ ] `delivery: fail when the bot persona drifts from the repo` — [dx] `self-check.sh --bot` compares
  `~/.orca/bots/deployer-warden/SOUL.md` with the versioned copy and names every differing clause · verify:
  `sh scripts/delivery/self-check.sh --bot`
- [ ] `delivery: dispatch an epic from the pilot chat` — [dx] one command prints the dispatchable tickets of an epic
  (respecting `spec-ready`, `needs-you` and the 3-worker cap) and starts workers with `--dry-run` support · verify:
  `sh scripts/delivery/dispatch-epic.sh --epic <n> --dry-run`
- [ ] `verify: re-check verified tickets weekly` — [dx] a scheduled run re-executes each `verified` ticket's
  verification commands older than 30 days and applies `needs-you` with the failing command · verify:
  `bun run check:delivery`

## 9. Out of scope

- A GitHub Projects board: labels are the state, a board is a view that can only drift.
- A vector store or wiki: `docs/architecture-design/` is the knowledge base, reviewed by PR.
- Autonomous merges without `auto-merge` or an explicit owner request.
- Multi-repository delivery: the loop stays inside `n0safe-labs/deployer`.

## 10. Verification

- **Commands:** `bun run check:delivery`, `sh scripts/delivery/self-check.sh --live`, `gh run view <run-id> --json
  conclusion` for the CI run of this PR.
- **Manual checks:** `gh issue list --label epic` shows one epic with three sub-issues; each body carries the nine
  template headings; `gh label list` shows 15 labels.
- **Done means:** the epic's tickets can each be dispatched by applying `spec-ready`, and the verifier can mark them
  `verified` with evidence — not that this RFD merged.
