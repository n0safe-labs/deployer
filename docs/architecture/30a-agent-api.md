# 30a — Agent API

> **Status:** canonical
> **Answers:** why the Agent API exists, how it differs from the BFF, the MCP
> server and an Agent Runtime, how capabilities are registered and invoked, and
> how external agents reach the platform safely.
> **Companion docs:** [04 — Services & BFF](./04-services-and-bff.md),
> [05 — Service Anatomy](./05-service-anatomy.md),
> [30 — MCP server](./30-mcp-server.md).

## 30a.1 Why a separate Agent API

The platform has four distinct responsibilities. They must not be mixed:

| Responsibility                                                    | Owner                                 | Does                                                                                                | Does not                                                  |
| ----------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Browser backend and web UI composition                            | **BFF** (`apps/api/tier/bff`)         | Screens, sessions, dashboard-shaped reads and writes                                                | Autonomous agent orchestration, capability discovery      |
| Agent-oriented capabilities, orchestration and execution policies | **Agent API** (`apps/api/tier/agent`) | Allowlisted capability gateway, cross-service agent workflows, confirmation/audit policies          | Own domain business rules, hold domain tables, run an LLM |
| Protocol adapter for LLM agents                                   | **MCP server** (`apps/mcp`)           | Exposes the Agent API gateway as MCP tools, resources and prompts over stdio using the official SDK | Define capabilities, call domain services, call the BFF   |
| Conversation + tool-loop runtime                                  | **Agent Runtime** (future consumer)   | Maintains conversations, builds model requests, executes tool calls, handles cancellation/limits    | Be required for the Agent API or MCP to work              |

The Agent API is **not an LLM runtime**. It does not hold model credentials, call
model providers, maintain conversations or inspect prompt text. It is the stable
platform interface that an agent runtime, an MCP client or another approved
consumer can call.

The BFF is **not** the agent backend. The dashboard does not depend on the MCP
server or the Agent API, and the Agent API does not depend on the BFF being
online.

```text
                    CONSUMERS
                         |
             +-----------+-----------+
             |                       |
             v                       v
        Dashboard              External agents
             |                 OpenCode / Claude
             v                       |
           BFF                       v
             |                  MCP Server (apps/mcp)
             |                       |
             |                       v
             |                  Agent API (apps/api/tier/agent)
             |                 /agent/capabilities/*
             |                 /agent/workflows/*
             |                       |
             +----                ---+
                   \              /
                    \            /
                Typed service clients
                         |
          +--------------+--------------+
          |              |              |
       svc-project    svc-runtime    svc-fleet / svc-health / svc-identity
```

## 30a.2 The Agent API application

`apps/api/tier/agent` (`@deployer/svc-agent`, internal port `3114`) is a normal
NestJS service in `apps/api/tier`:

- shared `EnvModule`, `DatabaseModule`, `AuthModule`, `RoleCatalogueModule`,
  `PreflightModule`, `ServiceHealthModule`, `EffectHostModule`,
  `EffectRuntimeModule`;
- the shared `createOrpcModule({ boundary: { service: 'svc-agent' }, ... })`
  hosting convention;
- Effect-first application services registered as `Context.Service` with
  `static readonly live`;
- the shared `bootstrapApiServer` composition root and `/health`,
  `/health/ready` probes.

It is not exposed publicly: there is no Traefik route and no published host
port. It is reached only on the private platform network by the MCP server (or a
future Agent Runtime) and by other approved internal clients.

Deployment topology pins `agent` to **one replica** always: orchestrator
`planTierReplicas('agent', ...)` returns 1 even with HA and
`DEPLOYER_SSE_FANOUT=redis` enabled. Redis fan-out scales `bff`/`fleet`/`runtime`
and `jobs` (the existing non-stateless fallback); stateless
`health`/`identity`/`project` scale per the HA flag. `agent` and the four purpose
worker services (`execution`, `delivery`, `maintenance`, `reconciliation`) stay
at one replica. The workers are not API surface and run no tier image. `agent`
stays at one replica because plans, audit entries and the actor-claim replay
guard live in process memory. A manual deploy/scale override can still
bypass the orchestrator; there is no runtime replica-count self-check yet.

### What the Agent API owns

- Capability discovery, description and execution.
- Agent-oriented workflows that orchestrate several domain services.
- Permission checks at the agent boundary and execution policies.
- Two-phase confirmation plans for mutating and destructive capabilities.
- Operation audit context (actor, organization, capability, risk, outcome).
- Structured, JSON-safe responses designed for LLM consumption.

### What it does not own

- Project, service, deployment, fleet, identity or health business rules.
  Those stay in `svc-project`, `svc-runtime`, `svc-fleet`, `svc-identity` and
  `svc-health`.
- Domain tables. The Agent API calls the owning services through typed oRPC
  contracts; it never reads or writes a domain service's tables directly.
- Human approval decisions. Production approvals and step-up decisions remain
  in the existing human-facing approval flow. The Agent API never auto-approves
  or auto-rejects them.
- LLM orchestration.

## 30a.3 Service clients and transport

The Agent API uses `@deployer/service-client` with an application-local registry
that maps the domain services it needs (`project`, `runtime`, `fleet`, `health`,
`identity`) to their internal origins from `@deployer/env` (`svc-<name>:<port>`).
It does not copy the BFF's screen composition registry and it never calls the
BFF.

Every outgoing call is an Effect call bound to the owning service's typed
contract. The shared per-request auth context (`serviceAuthHeaders`) attaches:

- a fresh, short-lived, audience-bound actor claim for the destination service;
- the caller's own credential (API key / explicit session token / cookie where
  present) required by the domain service's own session resolution;
- the active organization selection, made authoritative by the session/API key
  or left as the prior header/cookie/default for legacy org-less sessions;
- W3C trace headers.

Only these explicit credentials travel. Arbitrary inbound HTTP headers are never
forwarded, and internal service origins are never returned to an LLM. Raw
credentials still travel beside the signed claim as transitional compatibility.

The destination service still performs its own authorization (project
membership, state machine, approval policy, quotas, MFA). The agent-boundary
check is an additional ceiling, not a replacement.

## 30a.4 Authentication and actor propagation

The Agent API authenticates each caller itself; it does not rely on the BFF's
request context.

At the HTTP edge, the same shared tenant + actor-claim context as the BFF
resolves the caller's session (Better Auth session, Deployer API key, or an
explicit session token) for the request, using the shared `SessionResolver`.
The resolved facts are stored per request in `AsyncLocalStorage` (never in
global mutable state) and include:

- the actual caller identity (user id, role, session id);
- the API key's role ceiling, resource scope and recorded permissions;
- enrolled MFA facts for the organization MFA policy.

**Authoritative organization.** The organization comes from the authenticated
session (`session.activeOrganizationId`) or the API-key row
(`apikey.organizationId`), propagated through local and remote session
resolution, identity introspection, session tokens, actor claims, tenant ALS and
outbound `x-organization-id`. A conflicting explicit `x-organization-id` header
for an authenticated session is refused with `403 Forbidden`; a conflicting
cookie is ignored; legacy sessions with no organization keep the prior
header/cookie/default behavior. The Agent controller uses this authoritative
organization for plans and audit records.

**Signed actor claims.** The shared auth middleware verifies signed actor claims
(`x-actor-claim`) with `verifyClaim` when `ACTOR_CLAIM_SECRET` is configured.
Audience is the service name without `svc-` (e.g. `svc-project` -> `project`),
derived from `SERVICE_NAME`/`OTEL_SERVICE_NAME`/`DB_SERVICE`. Invalid, expired,
wrong-audience, tampered, replayed or non-actor claims fail closed with no raw-
credential or context fallback. The replay guard is in-process only (single
replica). An unset secret keeps the legacy credential path; raw credentials
still travel beside claims as transitional compatibility. Production refuses a
dev placeholder or a secret shorter than 32 characters.

The shared `serviceAuthContextEdge` mints an audience-bound claim per outgoing
leg. Its credential ceiling travels inside the claim, so an API-key-authenticated
call cannot exceed the key's role, permission set or project/environment scope,
even when the key's owner is more privileged. `Authz` capability resolution is
not memoized process-wide: credential ceiling/MFA changes and grant revocation
are reflected on the next check.

Agent capability invocations additionally declare required permissions and a
scope. The capability authorization service checks the caller against the
shared access policy (including project-scope membership and credential
ceilings) for platform-scoped capabilities and for project-scoped capabilities
carrying a concrete project id. Resource-scoped capabilities that only name a
service/environment/deployment (or a project-wide list with no project id)
delegate the permission and credential-ceiling check to the owning domain
service, which resolves the resource to its project and enforces the same
policy; they are never widened to platform scope. Unknown/expired/forged
credentials are rejected by `requireAuth()`; there is no shared administrator
identity and no process-wide fallback credential for remote callers. For stdio
MCP the operator supplies the credential for that local connection; a remote MCP
transport would authenticate each caller independently.

## 30a.5 The capability system

The Agent API exposes a curated capability system, not a generic RPC tunnel.

**Registry (allowlist).** Capabilities are declared explicitly in the
application and registered in a `CapabilityRegistry`. Nothing is derived
automatically from NestJS providers, oRPC contracts or service methods. Duplicate
ids are rejected. The registry never resolves arbitrary service names, provider
names, method names, URLs or network destinations.

**Metadata.** Every capability definition carries:

- stable `id` (e.g. `deployments.trigger`);
- human-readable `name` and detailed `description`;
- `domain` and `category` (`inspection`, `diagnosis`, `planning`, `mutation`,
  `workflow`);
- `keywords` for discovery;
- actual `inputSchema` and `outputSchema` JSON Schemas converted from its Zod
  schemas;
- `requiredPermissions` and primary authorization `scope`;
- `risk` (`read`, `write`, `destructive`);
- `sideEffects` and execution `constraints`;
- `requiresConfirmation` and confirmation TTL.

**Discovery.**

- `capabilities.search` searches by query, domain, category and keywords and
  returns concise summaries + stable ids, never the whole registry.
- `capabilities.describe` returns the complete definition including the actual
  input JSON Schema and constraints.
- `capabilities.invoke` executes one allowlisted entry.

**Invocation sequence.** The dispatcher always:

1. resolves the capability id;
2. confirms it exists and is exposed;
3. resolves the authenticated actor and active organization;
4. checks the actor's required permissions, scope and credential ceiling;
5. validates arguments against the capability's own Zod schema server-side;
6. applies risk and confirmation policy;
7. invokes the typed implementation through domain service clients;
8. converts the result into a sanitized, JSON-safe structured response;
9. records an audit event with actor, organization, capability, risk, target,
   outcome, audit id and correlation id.

Validation never trusts what the LLM claims to have validated. Sanitization
removes credential-shaped values and sensitive keys (private/signing keys,
credentials, DSN/connectionString, passphrases, session/auth/cookie variants),
non-http URL credentials, PEM blocks and `Error`/`AggregateError` fields; it
enforces bounded arrays/object keys, depth/string limits and cycle safety.
Secrets, credentials, internal actor claims and service origins are never
returned.

**Audit trail.** Audit entries always include `target` (sanitized resource ids)
and are also emitted as structured logs without `argsSummary`. The trail is a
bounded in-memory FIFO; audit storage or log failure explicitly fails the
operation rather than silently dropping a record. Workflow calls
(`workflows.inspectProject`, `workflows.diagnoseDeployment`,
`workflows.prepareDeployment`) are audited too.

### Two-phase writes

Capabilities with `requiresConfirmation: true` (writes and destructive actions)
are two-phase:

1. Calling `capabilities.invoke` without `approve` produces a **plan** with a
   summary, target ids, risk, required permissions, expiration and a fresh
   64-hex `planHash` (SHA-256 over canonical capability id, arguments, target
   facts, actor and organization plus a fresh random nonce). **No domain write
   is made.**
2. Calling again with `approve: true`, the same `planHash` and identical
   arguments executes once. The claim is atomic and single-use, so concurrent
   approvals execute at most once. Plans are in-memory only (bounded, lost on
   restart), fixed five-minute expiry, and bound to the actor, organization,
   capability, exact arguments and target.
3. Replanning never refreshes or resets an existing or claimed plan: an old plan
   keeps its fixed expiry and a new plan requires fresh approval under its own
   hash. Unknown, expired, mismatched, replayed or cross-actor/org plan attempts
   are refused.

Execution re-checks permissions and revalidates against the domain service's
live state. A production deployment may still return `awaiting_approval`; the
Agent API reports it and never bypasses the runtime's approval process. There
are no approve/reject capabilities.

## 30a.6 Current capabilities and workflows

The current registry has exactly **30 capabilities**, backed by real typed
domain operations:

- **Projects:** `projects.list`, `projects.get`
- **Services:** `services.list`, `services.get`
- **Deployments:** `deployments.list`, `deployments.get`, `deployments.logs`,
  `deployments.diagnose`, `deployments.plan`
- **Deployment writes (two-phase):** `deployments.trigger`,
  `deployments.rollback`, `deployments.scale`, `deployments.cancel`,
  `deployments.retry`, `deployments.promote`
- **Release sets:** `releaseSets.list`, `releaseSets.get`,
  `releaseSets.create` (two-phase)
- **Other domain reads:** `environments.list`, `domains.list`, `groups.schema`,
  `approvals.list`, `fleet.nodes`, `previews.list`, `platform.health`,
  `databases.list`, `databases.get`, `databases.backups`, `backups.list`,
  `audit.list`

The `workflows` namespace exposes curated multi-step operations that compose
typed domain calls:

- `workflows.inspectProject` — project, services, environments and recent
  deployments in one read-only inspection.
- `workflows.diagnoseDeployment` — deployment record + bounded log tail, with
  deterministic findings, evidence and next actions. Read-only.
- `workflows.prepareDeployment` — the runtime's read-only deployment dry run and
  next-step guidance. It never writes; execution uses the two-phase
  `deployments.trigger` capability.

Workflows are not discoverable capabilities. They enforce agent-boundary
permissions and delegate domain authorization to the owning services. The full
MCP migration and deprecated-surface classification (Fleet, Domains, Approvals,
Release Sets, Previews, Environments, Metrics, Audit, Databases, Backups, etc.)
is in [30 — MCP server](./30-mcp-server.md) §30.6; operations that existed only as
BFF-composed screen payloads are not exposed as fake domain capabilities.
The restored capabilities are `previews.list` (fleet project previews; scope
project, `project:read`, requires a `projectId` UUID), `groups.schema` (project
static group settings schema; scope platform, `settings:read`) and
`databases.backups` (runtime backup executions; scope project, `project:read`,
optional `databaseId`/`limit`/`projectId` hint; the runtime enforces project
membership and operator access). Remaining deprecated surfaces are
`group.domains`, `releaseSets.rollback`, `audit.verify`, `audit.retention`,
`metrics.summary`, `deployer.version` and `deployer://platform/metrics`;
`access.audit` is covered by `audit.list`.

## 30a.7 MCP integration

`apps/mcp` uses the official MCP TypeScript SDK (`@modelcontextprotocol/server`)
for protocol initialization, tool listing/invocation, resources, prompts and the
stdio transport. It no longer implements JSON-RPC by hand.

It uses the official oRPC v2 MCP integration (`@orpc/mcp` `McpRegistrar`) over a
router created from the typed Agent API client (`createRouterFromClient`). The
registrar is filtered to the three capability gateway procedures, so the default
MCP tool catalogue remains small:

- `deployer.search_capabilities` → `capabilities.search`
- `deployer.describe_capability` → `capabilities.describe`
- `deployer.invoke` → `capabilities.invoke`

The MCP server holds no second capability registry and no hand-maintained
capability schemas for individual operations; the Agent API resolves and validates
the capability-specific schemas. Input/output JSON Schemas and tool names derive
from the Agent contract metadata. MCP resources (`deployer://…`) and prompts map
to Agent API capabilities/workflows where a concrete backed operation exists;
the `diagnose-release` prompt uses the `deployments.diagnose` capability, backed
by deterministic diagnosis rules.

The MCP server receives a caller credential from its environment
(`DEPLOYER_API_TOKEN`, a bearer token or `dk_…` API key) and reaches the Agent
API through `DEPLOYER_AGENT_API_URL` (private service DNS in a deployed stack,
e.g. `http://svc-agent:3114`). The token is sent only to the configured Agent API
in request headers and never appears in URLs, results, errors, logs or resources.
No newer public port is introduced for the Agent API.

## 30a.8 Advisory Assistant is not an agent

The existing dashboard Assistant (`apps/api/tier/bff/src/modules/ai`,
`apps/dashboard/src/app/(app)/assistant`, `apps/dashboard/src/domains/ai`) is a
one-shot **advisory** LLM integration:

- gathers server-side evidence, redacts it, builds a prompt, calls an
  OpenAI-compatible/Anthropic/local endpoint and stores the suggestion and usage;
- returns text advice to the operator; it does not execute model-requested tool
  calls, does not run an agent loop and does not call the MCP server or the
  Agent API.

It remains limited to that advisory responsibility during this migration. It is
not exposed as an autonomous deployment capability and is not given deployment or
secret-management tools.

A future conversational dashboard agent would be a separate **Agent Runtime**
that consumes the Agent API (directly or through an Agent Runtime service). The
Agent Runtime owns the model loop, conversation state, tool-call execution,
cancellation and execution limits; the Agent API remains the stable capability
interface. No LLM orchestration framework is introduced by this migration.

## 30a.9 Adding a capability

1. Add a Zod input/output schema with `.describe()` metadata and a typed
   implementation that calls the owning domain service through its contract.
2. Register the capability explicitly in the registry with id, name, description,
   domain/category, permissions, scope, risk, side effects, constraints and
   confirmation policy.
3. Add tests for validation, permissions/ceiling, risk/confirmation and result
   sanitization/audit.
4. Update the MCP resource/prompt mappings only when a useful mapping exists;
   avoid adding one MCP tool per capability.
