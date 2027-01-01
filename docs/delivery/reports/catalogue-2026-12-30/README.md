# Master catalogue — 2026-12-30

Read-only extraction of all 802 docs under `docs/` at `origin/rewrite-v3` `9f142e85a`, plus `apps/**`
and `packages/**` and GitHub state (`gh` issue/PR/label inventory), done 2026-12-30.
Six area files (aud, arc, fea, qad, cod, git) were the intermediate step; the files in this directory
are the merged master, not a re-derivation.

## Files

| file | what it holds |
|---|---|
| `master.jsonl` | 11,826 rows, one JSON object per line: `mid,src,sid,title,kind,area,state,evidence,missing,target,deps,cluster,priority,rep` |
| `epics.json` | 21 epics `E01`–`E99`, each with `clusters`, `ticket_candidates`, `deferred`, `p0`, `goal`, `rfd` |
| `clusters.md` | per-cluster table: rep title, kind, area, members, merged ids, state, target, priority |
| `priority.md` | priority rules and every P0 cluster |
| `summary.md` | row/cluster counts, kind/state/target/priority distributions, ten biggest gaps |

## GitHub mapping

Issues were created from `issues/created.json` in the catalogue build (not committed here):
epics #68–#88 (21), tickets #89–#458 (370), bundles #459–#861 (403).
Tickets carry the `ticket` label, epics carry `epic`, bundles carry no label — the dispatch
automation ignores bundles until the owner promotes one.

| Epic key | Epic title | Epic issue | Wave | Clusters | Ticket candidates |
|---|---|---|---:|---:|---:|
| E01 | Delivery loop: merge gate, PR watch and ticket lifecycle | #68 | delivery-loop | 144 | 20 |
| E02 | CI signal: one workflow generation, required checks and hermetic tests | #69 | ci-reliability | 151 | 20 |
| E03 | GitHub state: PR bases, dependabot targets and repo metadata | #70 | github | 31 | 15 |
| E04 | J-wave: CLI online, relay pairing and node-agent | #71 | j-wave | 503 | 20 |
| E05 | Config and preview spine: declarative config truth and preview lifecycle | #72 | config-preview | 118 | 20 |
| E06 | Platform: one runtime topology, BFF surface and tier cutover | #73 | platform | 1022 | 20 |
| E07 | Authz and secrets: gates on every mutation, no credential exposure | #74 | platform | 876 | 20 |
| E08 | Deploy reliability: honest manifest, durable queue, rollback and retention | #75 | platform | 406 | 20 |
| E09 | Ingress and network: traefik config, DNS, domains and mesh lanes | #76 | platform | 625 | 20 |
| E10 | Dashboard console: one design system, honest pages, no dead routes | #77 | product-waves | 3055 | 20 |
| E11 | Observability: metrics time-series store, logs, alerts and usage | #78 | product-waves | 352 | 20 |
| E12 | Schema and data: migrations, ownership registry and dead tables | #79 | platform | 115 | 20 |
| E13 | Runtime SDK and Effect layers: typed contracts for app authors | #80 | product-waves | 764 | 20 |
| E14 | Settings, capabilities and plugins: one registry, one schema, one kind set | #81 | product-waves | 501 | 20 |
| E15 | Setup: one installer and one wizard | #82 | product-waves | 186 | 20 |
| E16 | Fleet and cluster: wired rollouts, node state and failover | #83 | product-waves | 341 | 20 |
| E17 | Docs truth: one state per claim, catalogue docs and decisions | #84 | delivery-loop | 238 | 20 |
| E18 | Test gates: hermetic specs, missing module specs and e2e proof | #85 | ci-reliability | 39 | 15 |
| E19 | Product: projects, environments and user journeys | #86 | product-waves | 648 | 20 |
| E20 | Integrations and tooling: source providers, MCP and repo scripts | #87 | platform | 32 | 0 |
| E99 | Decided-not-work and off-target rows (reconciliation only) | #88 | platform | 1500 | 0 |

Reconciliation: 11,647 clusters = 370 ticket rows + 11,277 bundle rows; 179 rows were absorbed by
dedupe. Cluster ids are unique across `master.jsonl`; every cluster belongs to exactly one epic.

## Find the issue for a cluster

Run from this directory. `created.json` is not committed, so the epic → issue map is inlined.

```sh
python3 -c "import json;c='CL-10557';e=json.load(open('epics.json'));m=dict(zip('E01 E02 E03 E04 E05 E06 E07 E08 E09 E10 E11 E12 E13 E14 E15 E16 E17 E18 E19 E20 E99'.split(),[68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88]));print(c,[json.loads(l)['mid'] for l in open('master.jsonl') if json.loads(l)['cluster']==c],k:=next(x['key'] for x in e if c in x['clusters']),m[k])"
```

Output: `CL-10557 ['ROW-10734'] E12 79` — cluster, member row ids, epic key, epic issue.

## Limits

- GitHub caps sub-issues at 100 per parent, which left one E10 bundle (#689) unlinked from its epic.
- Decided-not-work and off-target rows live in epic E99 (#88) for reconciliation only; they are not work.
- Rows are a snapshot at `9f142e85a`; the catalogue does not track later commits.
