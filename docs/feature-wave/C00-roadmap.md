# C-wave — next 30 big features

Wave C follows B01–B10 and the page-remediation R1–R4. Ten bundles of three
features each, every bundle with one manager and up to three workers. Managers
own disjoint paths and write exact shared-file edits in
`docs/feature-wave/Cxx-integration.md`; the primary wires the barrels, ownership,
modules, nav and migrations and commits.

## Rules

- Migration slots **0149–0178**, three per bundle, strictly increasing. No other
  slot is touched.
- No manager edits shared files: schema/contract barrels, `table-ownership.ts`,
  app modules, root package/bun.lock/turbo, `infra/**`, dashboard shell/nav.
  Write snippets instead.
- Real persisted state and typed failures. No fake success, no client-only
  writes, no polling loops.
- Run targeted vitest and `bun check --no-script` per touched workspace; format
  with `bun fmt`.
- No commits or pushes by managers or workers.

## Bundles

| Bundle | Features                                                                                                 | Migrations |
| ------ | -------------------------------------------------------------------------------------------------------- | ---------- |
| C01    | Access enforcement gate, scoped grants/role templates, effective-access explain                          | 0149–0151  |
| C02    | Sealed release manifest, durable deployment jobs, replay/passport                                        | 0152–0154  |
| C03    | Outbox consumer cursors, attention inbox v2, notification routing/escalation                             | 0155–0157  |
| C04    | One-command installer, platform self-backup/restore, upgrade/rollback productization                     | 0158–0160  |
| C05    | Real builders (nixpacks/railpack/buildpack/compose), build logs/SBOM/provenance, registry productization | 0161–0163  |
| C06    | GitHub App private repos + provider parity, PR preview environments, PR status checks                    | 0164–0166  |
| C07    | `deployer.yaml` plan/apply/drift/history, secret refs + env matrix, env clone/promotion/pause            | 0167–0169  |
| C08    | Managed database lifecycle, object-storage productization, scheduled-task productization                 | 0170–0172  |
| C09    | Public status page, ChatOps, scoped API tokens + OIDC workload identity                                  | 0173–0175  |
| C10    | AI-assisted ops, PWA/offline read + mobile approvals, accessibility/design gates                         | 0176–0178  |

## Integration order

1. C01–C04 in parallel. Integrate and commit each bundle.
2. C05–C08 in parallel. Integrate and commit.
3. C09–C10 in parallel. Integrate and commit.
4. Final migrations 0149–0178, full gates, dev-stack verification.

## Honest degradation

Every feature must name what it cannot do without an external dependency
(provider key, Kubernetes cluster, second region, SMTP, Slack workspace, AI
provider). A typed refusal and a documented manual path are acceptable; a false
success is not.
