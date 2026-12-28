# 30 — MCP server

> **Status:** canonical
> **Answers:** how to run `@deployer/mcp`, what it exposes over MCP, how it talks
> to the Agent API, how the two-phase write guarantees work, and what is
> intentionally not exposed.
> **Companion docs:** [30a — Agent API](./30a-agent-api.md),
> [04 — Services & BFF](./04-services-and-bff.md).

## 30.1 What it is

`apps/mcp` is the protocol adapter that lets an MCP client (a coding agent, an
editor, a chat client) use the Deployer Agent API over stdio. It is **not** an
LLM runtime, not a second API and not a service with its own business rules.
The topology is:

```text
MCP client ──stdio──▶ @deployer/mcp ──typed oRPC client──▶ Agent API (svc-agent)
                                                               │
                                                               ▼
                                                   Domain services (project, runtime,
                                                   fleet, health, identity)
```

The MCP server is a client of the internal Agent API, never the BFF and never a
domain service directly. The BFF remains the browser-facing edge; the dashboard
does not depend on the MCP server or the Agent API. The Agent API authenticates
the caller independently (Bearer token or `dk_…` API key) and forwards that
identity, ceiling and audience-bound actor claims to the domain services.

`svc-agent` is internal/private-network only: no Traefik route and no published
host port. The orchestrator `planTierReplicas` pins `agent` to one replica always,
even with HA and `DEPLOYER_SSE_FANOUT=redis` enabled; Redis fan-out scales
`bff`/`fleet`/`runtime` and `jobs` (the existing non-stateless fallback), while
stateless `health`/`identity`/`project` scale per HA; `agent` and workers stay at
one. The Agent API keeps plans, audit entries and the actor-claim replay guard in
process memory. A manual deploy/scale override can still bypass the orchestrator;
no runtime replica-count self-check exists yet.

The MCP protocol is provided by the official MCP TypeScript SDK
(`@modelcontextprotocol/server`): initialization, `tools/list`, `tools/call`,
resources, prompts and the stdio transport are SDK-managed. JSON-RPC is not
hand-implemented. The tools are registered through the official oRPC v2 MCP
integration (`@orpc/mcp` `McpRegistrar`) over a router created from the typed
Agent API client (`createRouterFromClient`).

## 30.2 Configuration

The server reads its settings once at startup. Missing token or an invalid URL is
reported on stderr before the first request.

| Variable                 | Required | Default                 | Purpose                                                                                                                                           |
| ------------------------ | -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYER_AGENT_API_URL` | no       | `http://127.0.0.1:3114` | Internal Agent API origin. In a compose/swarm stack use the private service name, e.g. `http://svc-agent:3114`. No embedded credentials or query. |
| `DEPLOYER_API_TOKEN`     | **yes**  | —                       | Bearer token or `dk_…` API key for the actual caller. Sent as `Authorization: Bearer …` and, for a `dk_` key, also `x-api-key`.                   |

There is no cookie jar, browser login, device flow or refresh. The credential
belongs to the local MCP connection's user or explicitly scoped service identity;
it is not shared between unrelated users and is sent only to the configured Agent
API in request headers. A remotely hosted MCP transport would authenticate each
caller independently rather than reusing one process-wide privileged credential.

The token is never placed in a URL, tool result, error message, log line or
resource. Upstream failures are reported in a fixed safe form and the raw
Authorization / `x-api-key` values are not echoed. `fetch` uses
`redirect: "error"`, so a redirect cannot carry the token to another host.

### Running it

```bash
DEPLOYER_AGENT_API_URL=http://svc-agent:3114 \
DEPLOYER_API_TOKEN=dk_live_… \
bun --cwd apps/mcp run start
```

Example stdio client configuration:

```json
{
    "mcpServers": {
        "deployer": {
            "command": "bun",
            "args": ["/srv/deployer/apps/mcp/src/main.ts"],
            "env": {
                "DEPLOYER_AGENT_API_URL": "http://svc-agent:3114",
                "DEPLOYER_API_TOKEN": "dk_live_…"
            }
        }
    }
}
```

## 30.3 Tool surface

The default catalogue is deliberately small: **three gateway tools**, one per
Agent API capability procedure. Individual capabilities are discovered and
described dynamically through the Agent API registry rather than registered as
separate MCP tools.

| MCP tool                       | Agent API procedure     | Purpose                                                                                                                                                                              |
| ------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `deployer.search_capabilities` | `capabilities.search`   | Search the allowlisted capability catalogue by query, domain, category, keywords. Returns stable ids and concise summaries.                                                          |
| `deployer.describe_capability` | `capabilities.describe` | Return the full capability definition, including its actual input/output JSON Schemas, permissions, risk, side effects, constraints and confirmation policy.                         |
| `deployer.invoke`              | `capabilities.invoke`   | Invoke one allowlisted capability with server-side validated arguments. Read capabilities return a structured result; writes/destructive capabilities return a plan until confirmed. |

The tool names come from the Agent contract's OpenAPI `operationId` metadata.
The registrar is filtered to the capability gateway namespace so the MCP
catalogue does not grow with every internal operation. The MCP app holds no
second hand-maintained schema for individual capabilities; the Agent API resolves
the capability and validates its arguments.

Invalid arguments, unknown capability ids, authentication failures and upstream
Agent API errors surface as safe MCP tool errors. Structured agent results are
returned as MCP structured content (`structuredContent` + text content), so a
client can read both the model-facing text and the machine-readable result.

## 30.4 Two-phase writes

Writes and destructive capabilities are two-phase in the **Agent API**, and the
MCP server passes the protocol through unchanged:

1. `deployer.invoke` with the capability id and arguments (no `approve`) returns a
   plan containing a summary, target ids, risk, required permissions, expiration
   and a fresh 64-hex `planHash` (unique per issuance, SHA-256 over canonical
   capability id, arguments, target facts, actor/organization plus a random
   nonce). **No domain write is made.**
2. `deployer.invoke` again with identical arguments, `approve: true` and the same
   `planHash` executes at most once. The claim is atomic and single-use, so
   concurrent approvals execute at most once. The Agent API re-checks permissions
   and the owning domain service revalidates live state.

Plans are in-memory only (bounded, lost on restart), expire after a fixed five
minutes, and are bound to the authenticated actor, organization, exact capability,
arguments and target. Changing an argument, replaying a consumed hash, using an
expired hash or presenting another actor's/org's plan is refused before any
write. Replanning never refreshes or resets an existing or claimed plan: the old
plan keeps its fixed expiry and a new plan requires fresh approval under its own
hash. There are no approve/reject tools: production approvals and step-up
decisions stay in the human-facing approval system; a deployment may return
`awaiting_approval` and is never auto-approved by the MCP server or Agent API.

## 30.5 Resources and prompts

Resources and prompts are read-only/guided convenience wrappers over the same
Agent API; they do not call the BFF or domain services directly. They call the
implemented capabilities/workflows; workflows are not discoverable capabilities
and the MCP catalogue remains exactly the three gateway tools.

- Resources: `deployer://projects`, `deployer://projects/{projectId}`,
  `deployer://releases/{releaseId}`,
  `deployer://release-sets/{releaseSetId}`,
  `deployer://databases/{databaseId}`, `deployer://platform/health`,
  `deployer://approvals`, `deployer://tools`.
- Prompts: `deploy-service` (describe the `deployments.trigger` capability, show
  the plan, execute only after operator confirmation), `diagnose-release`
  (`deployments.diagnose` capability backed by deterministic diagnosis rules),
  `review-approvals` (summarise pending approvals; never approve/reject).

Resource reads use the typed Agent API client/client-side capability invocations;
missing or unauthorized data returns an MCP error rather than an empty invented
snapshot.

## 30.6 Migration from the BFF-based MCP server

The original `apps/mcp` was a standalone handwritten JSON-RPC server with a BFF
client and 34 static tools. It was migrated, not duplicated:

| Original capability                                                                                                                                                       | New home                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Process/workflow handshake, tools/list, tools/call, resources/prompts over stdio                                                                                          | Official MCP SDK `McpServer` + `StdioServerTransport`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Per-tool hand-maintained handlers and JSON Schema validation                                                                                                              | Curated Agent API capability registry + server-side Zod validation; MCP exposes the three generic gateway tools                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Projects, services, deployments, logs, diagnosis, fleet, previews, domains, approvals, release sets, environments, databases, backups, group settings schema, audit reads | Agent API capabilities (`projects.*`, `services.*`, `deployments.*`, `releaseSets.*`, `groups.schema`, `previews.list`, `approvals.list`, `fleet.nodes`, `environments.list`, `domains.list`, `databases.*`, `backups.list`, `audit.list`, `platform.health`) — 30 ids in the current registry                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Deployment/release-set writes with plan/approve                                                                                                                           | Agent API two-phase confirmation plans; MCP passes `approve`/`planHash` through `deployer.invoke`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `deployer://` resources and guided prompts                                                                                                                                | Preserved on the official SDK and backed by Agent API capabilities/workflows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| BFF-only screen/composed payloads                                                                                                                                         | Not migrated as fake domain capabilities; dashboard/BFF screen composition remains in the BFF. Remaining deprecated classification: `metrics.summary` and `deployer://platform/metrics` are BFF-only composition; `deployer.version` is local metadata (use MCP `serverInfo`); `audit.verify` and `audit.retention` are BFF/orchestrator-internal only; `group.domains` has a project contract but no project handler; `releaseSets.rollback` is BFF multi-step composition over `deployments.rollback` with no runtime set-level op; `access.audit` is covered by the current identity `audit.list` capability (do not restore the old name). Restored in the current 30-id registry: `previews.list` (fleet project previews; scope project, `project:read`, required `projectId` UUID), `groups.schema` (project static group settings schema; scope platform, `settings:read`) and `databases.backups` (runtime backup executions; scope project, `project:read`, optional `databaseId`/`limit`/`projectId` hint; the runtime enforces project membership and operator access; the platform-level `backups.list` remains). Add any name only when backed by a real domain operation or concrete Agent workflow. |
| Local node-agent Unix socket tools (`runtime.call` in `apps/mcp/src/tools/runtime.ts` in older checkouts)                                                                 | Not present in the current checkout; no unrestricted arbitrary-path/method dispatcher is introduced. Any future local runtime extension stays node-local, socket-validated, workload-token isolated and separate from the remote Agent API.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

The Agent API never exposes an arbitrary service name, NestJS provider, method,
URL or internal RPC procedure. Capabilities are an explicit allowlist; the generic
gateway only dispatches to registered entries.

## 30.7 Security and safety guarantees

- Reads never change state; mutating/destructive capabilities are allowlisted and
  two-phase with unique per-issuance `planHash`, atomic single-use claims and
  fixed five-minute expiry.
- Authentication is independent of the BFF; the caller's API key/session identity,
  role ceiling, project/environment scope and organization are preserved. The
  organization comes from the authenticated session/API-key row; a conflicting
  explicit `x-organization-id` header is refused `403 Forbidden`, a conflicting
  cookie is ignored, and legacy org-less sessions keep prior header/cookie/default
  behavior. Signed actor claims (`x-actor-claim`) are verified with `verifyClaim`
  when `ACTOR_CLAIM_SECRET` is configured; audience is the service name without
  `svc-` (from `SERVICE_NAME`/`OTEL_SERVICE_NAME`/`DB_SERVICE`); invalid, expired,
  wrong-audience, tampered, replayed or non-actor claims fail closed without
  raw-credential/context fallback. Replay guarding is in-process (single
  replica); unset secret keeps the legacy credential path and raw credentials
  travel beside claims transitionally. Production refuses a dev placeholder or
  short secret. `Authz` capability resolution is not memoized process-wide, so
  ceiling/MFA changes and grant revocations apply on the next check. Domain
  services still enforce their own authorization and approval policies.
- No shared administrator identity is used; credentials are per request/connection
  and are never returned in results, errors, logs, plans or resources.
- Agent results are sanitized to bounded, cycle-safe JSON-safe structured values;
  secrets, credentials (including private/signing keys, DSNs, passphrases,
  session/auth/cookie variants, non-http URL credentials, PEM blocks and
  `Error`/`AggregateError` fields), internal actor claims and service origins are
  not exposed.
- Audit entries always include a sanitized `target` and are mirrored to structured
  logs without `argsSummary`; the bounded in-memory FIFO trail evicts oldest
  entries when full and is lost on restart (audit storage/log failure fails the
  operation). Workflow calls are audited too.
- Agent API has no Traefik route/published port and is reached only on the private
  platform network. The stdio MCP server is a local host process; any remote MCP
  transport must authenticate each caller independently. The token is never
  logged or returned.
- Logs, repository content, deployment output and environment-provided text are
  untrusted data to the model, never trusted execution instructions.
- Local runtime functionality, if present, is isolated from remote API access.

## 30.8 Tests and build

```bash
cd apps/mcp
bun run type-check
bun run test
bun run build
```

The suite is offline: it uses a fake Agent API transport/client and the official
MCP SDK in-memory transport/inspection APIs. It covers SDK initialization, tool
registration/discovery (exactly the three gateway tools), capability describe,
invoke and structured outputs, invalid arguments, authentication/upstream errors,
resource/prompt registration and reads, two-phase plan/approve pass-through,
secret redaction and local-runtime absence.
