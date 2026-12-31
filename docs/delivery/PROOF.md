# Proof — run the change for real, then show it

Review reads the diff. **Proof** runs the thing and shows what happened. It is the difference between "the diff looks
right" and "here is the output of the command that proves it". A ticket is never `verified` on a diff alone when its
surface can be exercised.

Every ticket carries a `### Proof` section. The reviewer checks it, the verifier re-runs it, the weekly audit flags a
`verified` ticket whose proof no longer reproduces.

## What proof is, per surface

| surface | proof | command shape |
| --- | --- | --- |
| `ux` | the dashboard rendered and driven: the RFD states appear, plus axe and the component tests | `bun --cwd packages/e2e-dashboard run test:e2e` · `bun --cwd apps/dashboard run test:component` · axe run in the e2e suite |
| `dx` | the command or help text run from a clean checkout, error path included | the exact command, e.g. `bun run <script> --help`, plus one run of the failure path |
| `backend` | the handler or contract test, and one failing-input case | `bun x turbo run test --filter=@deployer/<pkg>` |
| `infra` | the compose/script validation that CI runs | `bash scripts/…`, shellcheck, actionlint |
| `reorg` | `bun check --no-script` in the moved workspace + the import graph check | `bun run check:di-graph` |

A ticket that cannot be exercised (a pure type change, a dead-code removal) says so in `Proof` with `static only: <why>` and
the verifier falls back to `file:line` evidence. Everything else names a command.

## Where proof lives

- `### Proof` in the ticket body (see `templates/ticket.md`) — the commands, written by whoever filed the ticket, editable
  by the owner only.
- The PR body gets a `Proof:` block copied from what the worker actually ran, with the first line of real output, never
  invented output. A worker that did not run the proof says `Proof: not run — <why>`.
- The verifier re-runs the same commands on the merged commit. `verified` requires: every acceptance item has evidence,
  the proofs exit 0, and the gate checklist is satisfied.
- `proof-capture` on a PR step can save `proof/<n>.md` under `docs/delivery/proof/` when the change is worth a durable
  record (a UX flow, a CLI transcript). One file per PR, overwritten by newer runs.

## Gates, unchanged and additive

The gates from `WORKFLOW.md` §8 stay. Proof adds a requirement, never removes one:

- `ux` — an axe violation or a missing RFD state is blocking; screenshots are named by path in the proof block (the e2e
  suite writes them under `test-results/`).
- `dx` — a `--help` or error message that does not name the cause and the next command is blocking.
- `reorg` — proof is `bun check --no-script` plus the dependency graph check; a behaviour change is blocking.

## The rule that keeps it honest

A proof that was not run is `Proof: not run`, and it blocks `verified`. A proof that passes only after a retry, with a
flake, is recorded with the attempt count. When a `verified` ticket's proof fails at the next audit, the audit reports
`drifted: <command> failed: <first error line>` and never labels; a human or chat turn applies `needs-you`, not
`needs-work` — the fix-round cycle ends at merge.
