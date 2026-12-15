# F-wave — thirty more big features

Wave F follows the D/E waves and the thirty-feature rewrite-v3 wave. It has two
jobs: finish the runtime app-door/product roadmap that makes deployed workloads a
real developer platform, and close the remaining operator-facing production gaps
(certificates, fleet history, previews, runbooks, observability, alerting,
databases, access governance).

Ten bundles of three features each. One manager per bundle, up to three workers.
The primary wires shared files and commits.

## Where the wave runs

Worktree **`/Users/mathis/.local/share/opencode/worktree/fwave`**, branch
`fwave`, cut from `origin/rewrite-v3` at `1af0cf9b2`.

**Never commit or push from a worker or a manager.** The primary integrates and
commits.

## Rules

- Migration slots **0239–0268**, three per bundle, strictly increasing. Assigned
  slots below are reserved; the primary renumbers every F migration into one
  monotonic sequence (slot order == directory-name order) before the final pass.
  No other slot is touched.
- No manager edits shared files: schema/contract barrels,
  `packages/schema/src/ownership/table-ownership.ts`, app modules, root
  package/bun.lock/turbo, `infra/**`, dashboard shell/nav/routes. Write exact
  snippets in `docs/feature-wave/Fxx-integration.md`.
- Real persisted state and typed failures. No fake success, no client-only
  writes, no polling loops. Every feature that cannot work without an external
  dependency names it and refuses with a typed error and a manual path.
- Every new controller declares exactly one access middleware; the
  `check:access-requirements` ledger may only shrink.
- Gates: targeted vitest for the owned specs; `bun check --no-script <owned
paths>`; format touched files only. **Do not run `tsc` / `bun x tsc` / root
  build-type tasks. Do not run whole-workspace lint/format checks repeatedly.**
- Runtime app-door security gate: do not enable the app door by default until
  the P0 fixes in F01.2 are implemented and tested. Existing disabled-by-default
  behaviour stays until then.

## Bundles

| Bundle | Manager                             | Features                                                                                                                                                                                                          | Slots     |
| ------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| F01    | Runtime trust foundation            | Workload credential lifecycle, node sync and verifier parity; production app-door security and provisioning gate; app-door hash-chained audit plus per-workload rate limits/quotas                                | 0239–0241 |
| F02    | Runtime protocol and SDK            | Canonical protocol spec/OpenAPI/JSON Schema/vectors/conformance runner; protocol version negotiation and feature gating; TypeScript SDK 1.0 streaming/helpers/fake-agent harness                                  | 0242–0244 |
| F03    | Certificate and TLS lifecycle       | Custom certificate upload/rotate/assign with sealed key and history; ACME auto-renew and TLS policy settings applied to Traefik; wildcard DNS-01 issuance with renewal attempt history and reachability checklist | 0245–0247 |
| F04    | Fleet history and image scans       | Persisted fleet-wide task/task-event history; node-tagged engine/network event log; image-scan lifecycle policy, retention/prune and vulnerability rollup                                                         | 0248–0250 |
| F05    | Preview policy and lifecycle        | Enforce group `previews.*` policy in fleet/runtime; preview protection, approval queue and preview-scoped secrets/dependencies; preview operator controls with filters and pagination                             | 0251–0253 |
| F06    | Runbook and secret-rotation console | Runbook BFF/dashboard console; secret-rotation BFF/dashboard with policies, leases, runs, health, rotate-now and step-up reveal; wire alert/incident dispatchers to runbook system triggers                       | 0254–0256 |
| F07    | Observability retention and logs    | Retention scopes plus metric retention controls; runtime/service log drain delivery with flush, paged ledger and redaction; log explorer project filter, structured search and server-saved views                 | 0257–0259 |
| F08    | Alerting and notifications          | Alert evaluator coverage with real signal adapters and test preview; alert rule match history plus evaluator health; notification route digest background flusher with lease and idempotent ledger                | 0260–0262 |
| F09    | Managed database operations         | Offsite S3 backup destination with verification; backup schedule update, retention and pause controls; operation and branch detail console                                                                        | 0263–0265 |
| F10    | Access governance                   | Access reviews over project collaborators/group grants with revoke path; reviewer-gated decisions and reviewer directory; effective-access explain/simulate parity                                                | 0266–0268 |

## Integration order

1. Batch 1: F01 (runtime trust), F03 (certificates), F04 (fleet history).
2. Batch 2: F02 (protocol/SDK, after F01), F05 (previews), F06 (runbooks/rotation).
3. Batch 3: F07 (observability), F08 (alerting), F09 (databases).
4. Batch 4: F10 (access governance), final integration and full scoped gates.

## Definition of done for a bundle

Every feature either works end to end against real stored state, or refuses with
a typed error naming the dependency it lacks — never a screen that pretends. Its
integration doc holds exact shared-file snippets, tables and slots claimed, the
degraded paths it accepts, and the commands its manager actually ran.
