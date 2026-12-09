# Page audit — 2026-12-09

Read-only audit of every dashboard route and the setup wizard, split into 13
page-area workstreams. The product tree is concurrently being changed by feature
workstreams B01–B10, so each audit uses the committed baseline
(`rewrite-v3`, `9e331a43d` / `6f3cab88b`) and notes visible in-progress edits
separately.

## Method

Each page gets:

- **Verdict** — `KEEP`, `ENHANCE`, `REBUILD`, `REMOVE` (or merge/split).
- **Priority** — `P0` broken/security/data loss, `P1` major missing
  functionality, `P2` UX/consistency, `P3` polish.
- **Evidence** — exact `path:line` in the current tree.
- **Concrete change** — what should work differently, not just “improve”.

Every finding is checked against the implementation chain: page → domain hooks →
`packages/contracts/bff` → BFF controller/service → tier service → schema/DB. A
control that only writes `localStorage`, a hardcoded array, a preview-only label
or a no-op success toast is a finding, not a feature.

## Workstreams

| ID  | Area                                                                                                                   | Report                          | Status                         |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------ |
| P01 | Home, infrastructure, platform health, notifications                                                                   | `P01-home-infra-health.md`      | done                           |
| P02 | Access: users, roles, invitations, keys, review, access audit                                                          | `P02-access.md`                 | done                           |
| P03 | Audit, inbox/incidents, requests                                                                                       | `P03-audit-inbox-requests.md`   | done                           |
| P04 | Fleet: nodes, containers, images, mesh, networks, volumes, provision                                                   | `P04-fleet.md`                  | done — remediation in progress |
| P05 | Network: routes, DNS, certificates, tunnels, providers, zones                                                          | `P05-network.md`                | done                           |
| P06 | Releases: list, detail, queue, previews, sets, insights                                                                | `P06-releases.md`               | done                           |
| P07 | Services core: list, overview, build, components, health, history                                                      | `P07-services-core.md`          | done                           |
| P08 | Service ops: logs, metrics, ports, previews, runtime, schedules, settings, variables                                   | `P08-service-ops.md`            | done — remediation in progress |
| P09 | Settings core: account, preferences, authentication, company, alerts, email, notifications                             | `P09-settings-core.md`          | done                           |
| P10 | Settings integrations: GitHub, webhooks, deliveries, log drains, build servers, registries, secrets, node, status page | `P10-settings-integrations.md`  | done                           |
| P11 | Usage, metering, on-call, templates, groups, import, shared                                                            | `P11-usage-templates-groups.md` | done — remediation in progress |
| P12 | Sign-in, invite, device, upgrade, status page, setup wizard                                                            | `P12-auth-onboarding.md`        | done                           |
| P13 | Databases, backups, logs, metrics                                                                                      | `P13-data-logs-metrics.md`      | done                           |

Remediation is tracked separately in [`REMEDIATION.md`](./REMEDIATION.md): which
findings the feature wave fixed, which P0s remain, and the R1–R4 bundles.

## Consolidation rules

1. Deduplicate findings across page areas and against B01–B10; a finding already
   owned by a feature bundle is cross-referenced, not scheduled twice.
2. Fix P0 findings first (security, data loss, dead safety controls), then P1
   (core flows that do not work), then page removals/merges, then P2/P3.
3. A page marked `REMOVE` needs its nav entry, route and backend surface removed
   together; a page marked `REBUILD` gets a bounded spec before implementation.
4. The final plan keeps the existing feature-bundle migration reservations
   (`0119–0148`) and integration protocol intact.
