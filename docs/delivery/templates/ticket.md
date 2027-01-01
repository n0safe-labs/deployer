# Ticket body template (CLI)

The `###` headings are exactly the field labels of `.github/ISSUE_TEMPLATE/ticket.yml`. A ticket that drops a heading
fails intake and lands in `needs-you`. Copy this file, fill every line, pass it with `--body-file`.

### Parent epic

#<epic number>. Required; the dispatch run links it as a sub-issue and counts the epic's active workers.

### RFD path

`docs/architecture-design/RFD-<slug>.md` — must exist on `rewrite-v3`. `none: chore` for a `chore` ticket, `none: docs`
for a `docs` ticket (see `WORKFLOW.md` §13).

### RFD version

`<date> / <status>` copied from the RFD header, or `n/a` when the RFD path is `none: …`.

### Context (why now)

What breaks today, who hit it, and why this is the next step. One incident, log line or issue link. No history essay.

### Scope

Paths or workspaces this ticket is allowed to touch, one per line. A worker that needs a file not listed here stops.

### Acceptance criteria

1. One observable result per line, numbered from 1.
2. Each line answerable with a command's output or a `file:line`.

### Verification commands

    bun check --no-script
    bun --cwd apps/dashboard run test <name>

Exact, copy-paste, run from the repo root. No prose, no "manually verify".

### Surface

One of `ux`, `dx`, `backend`, `infra`, `reorg`. Determines the gate the reviewer and verifier apply.

### Proof

The commands that run the change for real, one per line (see `docs/delivery/PROOF.md`): the e2e or component suite for
`ux`, the exact command and failure path for `dx`, the handler test for `backend`. `static only: <why>` when the change
cannot be exercised.

### Out of scope

What this ticket deliberately does not do. Empty only when the boundary is genuinely obvious.
