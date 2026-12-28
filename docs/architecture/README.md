# Deployer Runtime Architecture

> **Status:** canonical target architecture — supersedes
> `docs/setup-lifecycle-complete.md` (setup-as-an-app), `docs/startup-flow-explained.md`
> (orchestrator pipeline) and the deleted `api-bff-orchestrator.md`.
> **Scope:** node lifecycle, CLI onboarding, configurator, api services + BFF,
> networking/DNS, swarm, boot sequences.
> **Branch:** `rewrite-v3`

This series describes what Deployer is becoming. Read them in order; each one is
standalone but assumes the vocabulary of the previous.

| #   | Document                                                   | Answers                                                                                                                                                  |
| --- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | [Lifecycle & ownership](./01-lifecycle-and-ownership.md)   | What states can a node be in? Who owns which step?                                                                                                       |
| 02  | [CLI onboarding](./02-cli-onboarding.md)                   | `deployer status` / `deployer start`; first-run without a setup server                                                                                   |
| 03  | [Configurator protocol](./03-configurator-protocol.md)     | The outbound tunnel, browser UI, commands/events, revisions                                                                                              |
| 04  | [Services & BFF](./04-services-and-bff.md)                 | The service split, contracts, what the BFF owns                                                                                                          |
| 05  | [Service anatomy](./05-service-anatomy.md)                 | The mandatory NestJS file structure for every app                                                                                                        |
| 06  | [Networking & DNS](./06-networking-and-dns.md)             | No more `*.deployer.localhost`; dev ports; prod internal DNS + Traefik                                                                                   |
| 07  | [Swarm runtime](./07-swarm-runtime.md)                     | How the cluster is founded, joined, and how services are placed                                                                                          |
| 08  | [Boot sequences](./08-boot-sequences.md)                   | End-to-end worked examples with real log output                                                                                                          |
| 09  | [Implementation plan](./09-implementation-plan.md)         | The exact order of work, what is deleted, and how "done" is verified                                                                                     |
| 10  | [Developer journeys](./10-developer-journeys.md)           | plain dev · dev-supervised · local; operator first-run and daily use; how status is shown                                                                |
| 11  | [CLI as a client](./11-cli-as-a-client.md)                 | Local vs client modes, auth, full command surface, `configure`/`config`, exit codes                                                                      |
| 12  | [Architecture review](./12-architecture-review.md)         | Adversarial pass; the contradictions found and fixed; open items                                                                                         |
| 13  | [Readiness & boot gating](./13-readiness-and-preflight.md) | Preflight checks, why the port binds first, who answers "is it healthy?"                                                                                 |
| 14  | [The boot orchestrator](./14-orchestrator.md)              | Who decides setup vs tier, owns the phase, and gates every app                                                                                           |
| 15  | [Configurator](./15-configurator.md)                       | Hosted UI + outbound tunnel; what the relay may and may not see                                                                                          |
| 16  | [Web data](./16-web-data.md)                               | Server loader → hydration → cacheComponents cache policy                                                                                                 |
| 19  | [File structure](./19-file-structure.md)                   | Where a new file goes, when a folder becomes a scope folder, thresholds, pinned entries and the move workflow                                            |
| 28  | [Platform audit log](./28-platform-audit.md)               | What privileged mutations are recorded, how the hash chain works, and what it does not cover                                                             |
| 30  | [MCP server](./30-mcp-server.md)                           | The stdio MCP adapter over the Agent API, its gateway tools, resources, prompts and safety model                                                           |
| 30a | [Agent API](./30a-agent-api.md)                            | The internal capability gateway and workflows for agents; separate from BFF, MCP and an Agent Runtime                                                    |
| 31  | [Declarative configuration](./31-declarative-config.md)    | `deployer.yaml`: schema, plan/apply semantics, secret redaction, blocked fields and honest non-goals                                                     |
| 33  | [Platform upgrade](./33-platform-upgrade.md)               | The orchestrator upgrade journal exposed through the BFF and console: plan/begin/apply/status, confirmation, terminal states and rollback limits         |
| 34  | [Platform operational metrics](./34-platform-metrics.md)   | The JSON summary, the Prometheus scrape, alert codes and thresholds, auth and what a missing source means                                                |
| 35  | [GitLab webhooks](./35-gitlab-webhooks.md)                 | Signed GitLab deliveries, push → deployment, merge-request previews, idempotency, gates, teardown and known gaps                                         |
| 43  | [On-call & escalation](./43-on-call-escalation.md)         | Weekly schedules, timezones and overrides; policy steps and repeats; acknowledgement/recovery; dedupe and bounded history                                |
| 44  | [Postgres PITR & HA](./44-postgres-pitr-ha.md)             | WAL archiving, base backups and restore-to-time; streaming standbys, lease/failover and the phased path from snapshot backups                            |
| 38  | [Bitbucket Cloud provider](./38-bitbucket-provider.md)     | Workspace accounts, signed Bitbucket deliveries, push policy, pull-request previews, clone credentials and the wiring note                               |
| 42  | [Cloud node provisioning](./42-cloud-provisioning.md)      | Hetzner/DigitalOcean accounts, cloud-init join, contract ownership checks, reconcile limits and the `CLOUD_NODE_*` block                                 |
| 41  | [Metering & quotas](./41-metering-and-quotas.md)           | Collected metrics and units, sample → hourly/daily rollups, retention, read honesty, quota semantics and failure behavior                                |
| —   | [Access requirements](./access-requirements.md)            | How a procedure declares and proves what it needs: typed `accessRequired` in the controller, resources as plugins, roles as data, one policy writer      |
| —   | [Effect + oRPC conventions](./effect-orpc-conventions.md)  | Services, middleware, errors, lifecycle: how to write each Nest concept in Effect                                                                        |
| —   | [Scheduled workloads](./scheduled-workloads.md)            | One-shot jobs on a cron/interval clock: image/env resolution, overlap, TTL, the leader-only tick                                                         |
| —   | [Worker services](./worker-services.md)                    | Postgres-backed durable `jobs` queue (port 3107), six standalone scope worker apps/images (`apps/workers/*`), scheduling, leases and migration ownership |
| —   | [Billing & costs](./45-billing-and-costs.md)               | Price sheets and rates, cost centres, budgets and alerts, showback honesty, accounts/subscriptions/checkout, invoices/tax/dunning and the degraded paths |

## Executive summary

Three changes define the new architecture:

**1. Setup is not a server.** Today `apps/setup` is a second NestJS app that
serves a wizard, holds a gate that compose waits on, and hands the entry port over
before exiting. That app is deleted. Onboarding becomes a **CLI flow**
(`deployer start` on a node that has never been configured) that talks to a
**configurator** — the versioned browser UI plus a pass-through relay. The
configurator is **not a platform service** (a fresh node has nothing to host it):
the CLI either serves the UI on localhost or opens an outbound tunnel to the
remote relay. Nothing about a first-run install requires a bespoke server whose
only purpose is to exist before the platform does.

**2. The API is one BFF over several domain services.** `apps/api` stops being a
single NestJS application with ~20 product modules wired into one graph. It
becomes:

- `apps/api/tier/bff` — the only public HTTP surface; owns auth/session, SSR, and
  **real front-facing composition** (it aggregates, reshapes, authorises — it is
  not a pass-through proxy);
- `apps/api/tier/*` — domain services, the node agent and the orchestrator, **entity-first and CRUD-shaped**,
  each owning its aggregates, its tables, and its business rules;
- `apps/api/shared` — everything shared **inside** the API folder (platform core,
  config, auth, shared server bootstrap). Nothing here leaks into `packages/*`.

**3. No `*.deployer.localhost`.** The naming scheme (`api.deployer.localhost`,
`web.deployer.localhost`, `setup.deployer.localhost`) tied the whole system to a
loopback DNS trick that made every environment look like a special case. It is
removed. **Dev uses ports. Prod uses real internal networking (service-name DNS
on the platform network) plus one operator-chosen public domain** routed through
Traefik. See [06](./06-networking-and-dns.md).

## Non-goals (explicit)

- **No second supervisor.** The boot orchestrator (`apps/api/tier/orchestrator`)
  is the boot authority and readiness gate; it does not replace Swarm or the
  CLI. Long-running supervision stays with the supervisors and the swarm.
- **No in-process RPC bus.** Services are real processes with real boundaries.
- **No compatibility layer.** Old files are deleted as they are replaced
  (`core-rules`: replace, never bridge).
- **No `packages/*` promotion** for API internals. Shared API code lives under
  `apps/api/`.
