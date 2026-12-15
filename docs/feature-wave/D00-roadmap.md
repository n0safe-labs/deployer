# D-wave — the next 30 big features

Wave D follows B01–B10, the page remediation R1–R4 and the C-wave (C01–C10).
It is deliberately about **product completeness**, not new infrastructure: every
feature below closes a gap between "the platform can do this" and "an operator
can do this, safely, in one place".

Ten bundles of three features each. One manager per bundle, up to three workers,
disjoint paths. The primary wires every shared file and commits.

## Where the wave runs

Worktree **`/Users/mathis/.local/share/opencode/worktree/dwave`**, branch
`dwave`, cut from `7e2ca9dc3`. The main checkout is occupied by the
dashboard/fleet refactor; running here keeps both workstreams intact. Merge order
is the primary's call once that refactor lands.

**Never commit or push from a worker or a manager.** The primary cherry-picks.

## Grounding

- `docs/audit-2026-10-25/NEW-FEATURES.md` — the ranked top-15 operator gaps
  (node drain, replica scale, environment pause, deployment actions, copy-link
  invitations).
- `docs/implementation-plan-200.md` — the phase plan (verification strategy,
  definition of done).
- `docs/PLATFORM_SOURCE_OF_TRUTH_TODOS.md` — the API/Web tracks that must both
  land for a statement to be complete.
- `docs/feature-wave/C00-roadmap.md` — the C-wave's rules, which still apply.

## Rules

- Migration slots **0179–0208**, three per bundle, strictly increasing. No other
  slot is touched. Each bundle picks its own timestamps; the primary renumbers
  every D migration into one monotonic sequence (slot order == directory-name
  order) before the final migration pass, because the migrator sorts directory
  names and two bundles chose the same instant.
- No manager edits shared files: schema/contract barrels, `table-ownership.ts`,
  app modules, root package/bun.lock/turbo, `infra/**`, dashboard shell/nav.
  Write exact snippets in `docs/feature-wave/Dxx-integration.md`.
- Real persisted state and typed failures. No fake success, no client-only
  writes, no polling loops (the dashboard polling ratchet is enforced).
- Every new controller declares exactly one access middleware; the
  `check:access-requirements` ledger may only shrink.
- Gates: one workspace at a time, `bun check --no-script` plus targeted vitest;
  `bun fmt` the touched files. Heavy gates are the primary's.
- A feature that cannot work without an external dependency names the dependency
  and refuses with a typed error; a manual path is documented.

## Bundles

| Bundle | Features                                                                                                                                           | Slots     |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| D01    | Operator actions: node drain/pause with consequence preview; replica scale with guardrails; unified deployment cancel/retry/rollback action centre | 0179–0181 |
| D02    | Public developer platform: OpenAPI export, generated TypeScript SDK + typed examples, API reference portal with API-key UX                         | 0182–0184 |
| D03    | Template marketplace v2: catalogue gallery with categories and search, parameter forms with validation, version pins and verified badges           | 0185–0187 |
| D04    | Development environments: dev-session lifecycle (token, provisioning, heartbeat, cleanup), per-environment runtime capability, dev-mode console    | 0188–0190 |
| D05    | Collaboration: resource comments with mentions, activity feed per project, watch subscriptions with in-app delivery                                | 0191–0193 |
| D06    | Discovery: permission-aware global search, saved views and filters, recent/favourite resources                                                     | 0194–0196 |
| D07    | Billing self-serve: plan and seat management, invoice PDF download with tax IDs, usage-to-invoice reconciliation                                   | 0197–0199 |
| D08    | Support bundle: one-click diagnostics collection with redaction, log/metric bundle export, upload or download with a support reference             | 0200–0202 |
| D09    | First-run excellence: guided first project with a sample deployment, onboarding checklist with real completion state, post-setup health sweep      | 0203–0205 |
| D10    | Reach: complete en/de translation coverage with a coverage gate, RTL-safe layout primitives, accessibility audit gate with a shrink-only backlog   | 0206–0208 |

## Integration order

1. D01–D04 in parallel (operator actions, developer platform, marketplace, dev
   environments). Integrate and commit each bundle.
2. D05–D07 in parallel (collaboration, discovery, billing).
3. D08–D10 in parallel (support bundle, first-run, reach).
4. Final: migrations 0179–0208 applied to a scratch database, full gates, dev
   stack verification against the merged tree.

## Honest degradation

Node drain needs a cluster of more than one node; replica scale needs a runtime
that reports capacity; the SDK is generated from the served OpenAPI document, so
a procedure without a stable schema is excluded and named. Dev sessions need the
runtime's exec path; a node without it answers `dev_sessions_unsupported`. Every
such case is a typed refusal with a manual path, never a green badge.
