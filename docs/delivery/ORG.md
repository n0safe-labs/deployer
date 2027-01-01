# Org-wide delivery loop — boards, labels, routing, automations

> **Date:** 2027-01-01
> **Status:** Current. `docs/delivery/WORKFLOW.md` is the state machine; this file is the org-wide rollout of it across every
> active n0safe-labs repo.
> **Scope:** org boards map, per-repo boards, Status field and label→Status mapping, routing labels, `delivery-ops` scripts,
> the `n0safe:` Orca automations, and how a new repo joins.

The delivery loop was written for `n0safe-labs/deployer` only. On 2027-01-01 it was rolled out org-wide: every active repo
has a tickets board (and a roadmap board where it has epics), workspace-wide Orca automations (`n0safe: …`) cover all of
them, the delivery labels are shared, and three global boards hold cross-repo work. Docs stay in this repo
(`docs/delivery/`); the other repos link here.

## 1. Boards map

Repo boards (GitHub org projects, `n0safe-labs`):

| Repo | Roadmap board | Tickets board |
| --- | --- | --- |
| `n0safe-labs/deployer` | Deployer roadmap **#1** | Deployer tickets **#3** |
| `n0safe-labs/orca-fork` | Orca fork roadmap **#42** | Orca fork tickets **#43** |
| `n0safe-labs/n0safe-harness` | n0safe-harness roadmap **#44** | n0safe-harness tickets **#45** |
| `n0safe-labs/head-stack` | Head Stack roadmap **#46** | Head Stack tickets **#47** |
| `n0safe-labs/workspace` | Workspace roadmap **#48** | Workspace tickets **#49** |
| `n0safe-labs/agent-platform` | Agent platform roadmap **#50** | Agent platform tickets **#51** |
| `n0safe-labs/catalog` | — (no epics) | Catalog tickets **#52** |
| `n0safe-labs/.github` | — (no epics) | Org .github tickets **#53** |

Global boards:

| Board | Number | Holds |
| --- | --- | --- |
| Org roadmap — n0safe-labs | **#54** | cross-repo epics and portfolio bets (`org:roadmap`, `Horizon` now/next/later) |
| Orca — decisions & upgrades | **#55** | Orca decisions, fork upgrades, fork-sync (`orca:decision`, `orca:upgrade`, `orca:fork-sync`, `decision:*`, `status:*`) |
| Orca bots — todo | **#56** | bot tasks and decisions (`bot:todo`, `bot:*`) |

Every active repo gets a **tickets** board; a repo gets a **roadmap** board only when it has epics. All board definitions,
project ids, field ids and status option ids live in `boards.json` in the scripts folder (§5).

## 2. Labels

Every active repo carries the 19 delivery labels (same names, deployer colours and descriptions, from `labels.json`):

`epic rfd ticket spec-ready in-progress needs-review needs-work verified blocked needs-you ux dx no-ci reorg auto-merge doc verify needs-planning trivial`

The first 15 are the WORKFLOW §1 taxonomy; `doc`, `verify`, `needs-planning` and `trivial` are the four extra delivery
labels. Meaning and colours are in `docs/delivery/WORKFLOW.md` §1 and `labels.json`.

Plus the 17 routing labels (`routing_labels.json`):

| Group | Labels |
| --- | --- |
| Org roadmap | `org:roadmap` |
| Orca | `orca:decision`, `orca:upgrade`, `orca:fork-sync` |
| Bots | `bot:todo` |
| Decision state | `decision:proposed`, `decision:accepted`, `decision:rejected`, `decision:parked` |
| Status (Orca board) | `status:in-progress`, `status:shipped` |
| Bot state | `bot:planned`, `bot:in-progress`, `bot:waiting`, `bot:needs-you`, `bot:blocked`, `bot:done` |

## 3. Status field and label→Status mapping

Every repo tickets/roadmap board and the Org roadmap board share one Status field with 7 options:

`Todo | In Progress | Waiting for review | Needs changes | Waiting on owner | Blocked | Done`

| Label / state | Status |
| --- | --- |
| `in-progress` | In Progress |
| `needs-review` | Waiting for review |
| `needs-work` | Needs changes |
| `needs-you` | Waiting on owner |
| `blocked` | Blocked |
| `verified` or closed | Done |
| none of the above | Todo |

Resolution order: closed → Done, then `verified` → Done, then `blocked`, `needs-you`, `needs-work`, `needs-review`,
`in-progress`, else Todo.

- **Epics on a roadmap board** derive from their sub-issue children: In Progress if any child is `in-progress` or
  `needs-work`; Waiting for review if any child is `needs-review`; Done when all children are closed; otherwise Todo.
  Merged PRs on a roadmap board → Done.
- **Orca — decisions & upgrades (#55)** uses its own Status (`Proposed | Accepted | In progress | Shipped | Rejected |
  Parked`) from `decision:proposed|accepted|rejected|parked`, `status:shipped`, `status:in-progress`; closed → Shipped;
  default Proposed.
- **Orca bots — todo (#56)** uses `Planned | In progress | Waiting | Needs you | Blocked | Done` from
  `bot:planned|in-progress|waiting|needs-you|blocked|done` (with `needs-you`/`in-progress` fallbacks); closed → Done;
  default Planned.

Labels and issues stay the source of truth; Status is a derived mirror, never edited by hand.

## 4. Routing

`add_to_projects.py` adds open items to the boards:

- `epic` → that repo's roadmap board; `ticket`, `verify`, `doc`, `rfd` → that repo's tickets board; open PRs carrying
  `needs-review`, `needs-work`, `needs-you` or `blocked` → that repo's tickets board.
- Global routing by label: `org`/`org:roadmap` → Org roadmap #54; `orca:decision`, `orca:upgrade`, `orca:fork-sync`,
  `decision:proposed`, `decision:accepted` → Orca #55; `bot:todo` → Orca bots #56.

Routing is idempotent — existing items are detected, never duplicated.

## 5. Scripts (bot home, durable)

All org delivery scripts live in the bot home, not in this repo:

`/Users/mathis/.orca/bots/deployer-warden/skills/delivery-ops/scripts/`

| Script | Does |
| --- | --- |
| `setup_org_boards.py` | create/update every org board: fields, views, READMEs, links; writes `boards.json` |
| `sync_status.py` | labels → Status on every board (§3) |
| `add_to_projects.py` | routes open issues/PRs to the repo board and `org:*`/`orca:*`/`bot:todo` items to the global boards (§4) |
| `route_all` | wrapper entry point for a full routing pass |
| `sync_labels.py` | ensures the 19 delivery labels + 17 routing labels on every active repo (`labels.json`, `routing_labels.json`) |
| `sync_readmes.py` | writes every board's README from one template (includes the Status table below) |
| `ensure_repo_worktrees.py` | shallow-clones missing org repos under `/Users/mathis/projects/workspace/products/internal/<short>` and registers them with `orca repo add --path` |
| `create_org_automations.py` | creates/updates the `n0safe:` Orca automations (§6) |
| `automate_routing.py` | creates the `n0safe: board route issue` / `board route PR` automations |
| `gen_prompts.py` | generates `prompts/org/*.md` from the deployer prompts, replacing deployer with `<repo>`/`<short>`/`<base>` |
| `make_global_items.py` | seeds the three global boards with draft items |
| `set_draft_fields.py` | fills Priority/Horizon/Area/Kind on global draft items |
| `org_sync_all.sh` | one run of `sync_status.py` + `add_to_projects.py` (board status sync) |

State table (copy of the board README):

| Status | Meaning | Label behind it | The owner does |
| --- | --- | --- | --- |
| **Todo** | not started, waiting on consent or a free slot | `ticket` only | apply `spec-ready` when ready |
| **In Progress** | a worker is on it in its own worktree | `in-progress` | nothing |
| **Waiting for review** | PR open, reviewed clean | `needs-review` | review and merge (`merge #n` or `auto-merge`) |
| **Needs changes** | review found gaps; fix round (max 2) | `needs-work` | nothing (worker fixes it) |
| **Waiting on owner** | a decision or answer is needed | `needs-you` | answer on the issue/PR |
| **Blocked** | cannot proceed | `blocked` | clear what the comment names |
| **Done** | verified or closed | `verified` / closed | nothing |

## 6. Org-wide automations

All event automations are Orca automations with event scope `in=github:198316004:workspace` (the whole n0safe-labs org).
Prompts live in `/Users/mathis/.orca/bots/deployer-warden/skills/delivery-ops/prompts/org/` and use `<repo>`, `<short>`,
`<base>` placeholders resolved by the prompt header (`<repo>` = owner/name of the event repo, `<short>` = its name part for
`orca repo`, `<base>` = its default branch — deployer is `rewrite-v3`, every other repo `main`). Their manifest is
`prompts/org/manifest.json`.

| Automation | Trigger | Does |
| --- | --- | --- |
| `n0safe: spec dispatch` | `labeled` label=`spec-ready` | epic → sub-issues; ticket → capacity check, worker worktree on `ticket/<n>-<slug>`, `in-progress`, waits, reviews PR, arms per-PR watch (WORKFLOW §4) |
| `n0safe: PR review` | `pr_ready`, `review_requested` | review rounds counted, findings/clean labels, UX/DX/reorg gate checklists |
| `n0safe: CI babysit` | `ci_failed` | one fix attempt per commit on the PR branch; infra/foreign failures reported |
| `n0safe: ticket verify` | `pr_merged` | verifier on the merged commit, `verified` or `needs-you`, epic progress recomputed |
| `n0safe: issue comments` | `comment` | routes issue/PR comments to the bot (answers, `needs-you` replies) |
| `n0safe: plan request` | `labeled` label=`needs-planning` | owner asks the bot to plan: RFD, epic or tickets |
| `n0safe: label drift audit` | daily 09:15 | reports illegal label edges, stalls, stale RFD version, unarmed watches; never repairs |
| `n0safe: scrum master` | daily 08:30 | configures board items and reports hygiene; never repairs state labels |
| `n0safe: board status sync` | every 15 min (`*/15`) | runs `org_sync_all.sh`: `sync_status.py` + `add_to_projects.py` |
| `n0safe: board route issue` | `issue_opened` | runs `add_to_projects.py` for the new issue |
| `n0safe: board route PR` | `pr_opened` | runs `add_to_projects.py` for the new PR |

The old deployer-only event automations — `deployer: spec dispatch`, `deployer: PR review`, `deployer: CI babysit`,
`deployer: ticket verify`, `deployer: issue comments`, `deployer: plan request`, `deployer: label drift audit`,
`deployer: scrum master` — are **disabled**; the `n0safe:` ones cover deployer too. Two deployer-only automations remain
in their old place: `deployer: board split progress` stays enabled until the catalogue run ends, and `deployer: issue
triage` stays disabled (`n0safe: issue triage` likewise until mass issue creation is done).

## 7. A new repo joins

Run from the scripts folder:

1. `python3 ensure_repo_worktrees.py` — clone the repo locally and `orca repo add --path` it so workers can target
   `--repo name:<short>`.
2. `setup_org_boards.py` — add the repo to `BOARDS` in that file, then run it: creates the boards, fields, views and
   READMEs and rewrites `boards.json`.
3. `python3 sync_labels.py --repo n0safe-labs/<repo>` — creates/updates the 19 delivery labels plus the 17 routing labels.
4. `python3 sync_readmes.py` — writes the board READMEs.

No prompt edits are needed: the org prompts use `<repo>`, `<short>` and `<base>`, so the `n0safe:` automations pick up the
new repo from the `github:198316004:workspace` scope. Add its base branch if it is not `main` (deployer is `rewrite-v3`).

## 8. Verification

    test -f docs/delivery/ORG.md
    grep -q 'Org roadmap' docs/delivery/ORG.md
    sh scripts/delivery/self-check.sh
    bun run check:delivery

`scripts/delivery/self-check.sh` remains the repo-side check that the deployer taxonomy, forms, templates and automation
files agree (WORKFLOW §12); this file adds no automation file and changes no code.
