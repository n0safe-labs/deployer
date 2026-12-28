# AGENTS.md — apps/mcp (MCP server)

Read the root `AGENTS.md` first, then
[`docs/architecture/30-mcp-server.md`](../../docs/architecture/30-mcp-server.md)
and [`docs/architecture/30a-agent-api.md`](../../docs/architecture/30a-agent-api.md).

## What this app is

A stdio MCP server that is a **client of the internal Agent API**
(`apps/api/tier/agent`). It exposes three generic gateway tools
(`deployer.search_capabilities`, `deployer.describe_capability`,
`deployer.invoke`), read-only `deployer://` resources and guided prompts. The
official MCP TypeScript SDK handles the protocol; the official oRPC v2
`McpRegistrar` registers the tools from the typed Agent contract client.

It is not an LLM runtime, not a service, and has no database, Docker socket or
browser session. It does not talk to the BFF.

## Rules

- **Agent API only.** Never call the BFF or a domain service directly from this
  app. The upstream is `DEPLOYER_AGENT_API_URL`; the typed Agent client is the
  only transport.
- **Small generic surface.** Keep the default MCP catalogue to the capability
  gateway tools (filter `McpRegistrar` accordingly). Do not add one MCP tool per
  Agent capability or hand-maintain per-capability schemas here; discovery and
  validation live in the Agent API.
- **Official SDK.** Use `@modelcontextprotocol/server` and `@orpc/mcp`; never
  reimplement JSON-RPC, MCP lifecycle, resources or prompts by hand.
- **Writes are two-phase.** `deployer.invoke` passes `approve`/`planHash` through
  to the Agent API, which owns the in-memory, single-use, actor/org-scoped,
  five-minute plan store and revalidates permissions/live state. Do not add local
  write tools, shortcuts or approval bypasses.
- **Agent API is a single-replica, process-local dependency.** The orchestrator
  pins `svc-agent` to one replica (no HA/sticky failover), and plans/audit state
  live in process memory with an in-process actor-claim replay guard. A manual
  scale/deploy override can still bypass the orchestrator pin; there is no
  runtime replica-count self-check yet. A plan approve must hit the same Agent
  API process that issued it; a restart loses outstanding plans. Do not assume
  multi-replica or shared plan storage without an explicit shared-store design.
- **Agent API is private-network only.** `svc-agent` has no published port. The
  default `DEPLOYER_AGENT_API_URL=http://127.0.0.1:3114` is only for local,
  attached-network or private-tunnel use; never expose the Agent API publicly.
- **Stdio host caveat.** This app is a stdio child of the local MCP client (no
  network listener of its own) and inherits the host's network position and
  connection credential. A remote host must authenticate each caller
  independently. Only MCP messages use stdout; logs go to stderr.
- **No approval bypass.** Production approval and step-up decisions stay in the
  dashboard. Report `awaiting_approval`; never try to auto-approve. There are no
  approve/reject tools.
- **No browser session / shared admin identity.** The credential is the local
  connection's `DEPLOYER_API_TOKEN` (bearer or `dk_…` key). Remote transports
  must authenticate each caller independently; never use a process-wide
  privileged credential to represent unrelated users.
- **The token goes only to the Agent API.** Send it only in the upstream
  `Authorization` (and `x-api-key` for `dk_` keys) headers; never put it or
  upstream headers in a URL, tool result, error, log, resource or version report.
  Upstream error bodies are not echoed; redirects are refused.
- **Resources and prompts stay read-only/guided.** Back them with Agent API
  capabilities/workflows; missing or unauthorized data is an error, not an
  invented empty snapshot. The exact surface is:
    - Tools: exactly `deployer.search_capabilities`, `deployer.describe_capability`,
      `deployer.invoke` (the only gateway tools; workflows are not discoverable
      capabilities).
    - Resources: `deployer://projects`, `deployer://platform/health`,
      `deployer://approvals`, `deployer://tools`; templates
      `deployer://projects/{projectId}` (`workflows.inspectProject`),
      `deployer://releases/{releaseId}` (`deployments.get`),
      `deployer://release-sets/{releaseSetId}` (`releaseSets.get`),
      `deployer://databases/{databaseId}` (`databases.get`).
    - Prompts: `deploy-service` (`deployments.trigger`), `diagnose-release`
      (`deployments.diagnose` capability using deterministic diagnosis rules),
      `review-approvals` (`approvals.list`).
- **Restored capabilities.** The Agent API registry currently has 30 allowlisted
  capabilities. `previews.list` (fleet project previews; scope project,
  `project:read`, requires a `projectId` UUID), `groups.schema` (old MCP
  `groups.settings`; project static group settings schema, scope platform,
  `settings:read`) and `databases.backups` (runtime backup executions; scope
  project, `project:read`, optional `databaseId`/`limit`/`projectId` hint; the
  runtime enforces project membership and operator access) are current
  capabilities and are not deprecated. The platform-level `backups.list`
  capability remains separate.
- **Deprecated MCP surface.** Do not re-add these names/resources without a real
  backing operation; classification:
    - `metrics.summary`: not backed (BFF-only composition, no Agent
      capability/client).
    - `deployer.version`: not backed (local metadata; use MCP `serverInfo`).
    - `group.domains` (old MCP `groups.domains`): not backed (project contract
      only, unimplemented `KNOWN_GAP`).
    - `access.audit`: backed via current identity auth-audit capability
      `audit.list` (not old platform audit; do not restore old name).
    - `audit.verify`: not backed/reachable through existing Agent API
      (BFF/orchestrator-internal only).
    - `audit.retention`: not backed/reachable through existing Agent API
      (BFF/orchestrator-internal only).
    - `releaseSets.rollback`: ambiguous (BFF multi-step composition over
      reachable `deployments.rollback`; no set-level op/Agent workflow).
    - `deployer://platform/metrics`: not backed (same BFF-only metrics as
      `metrics.summary`).
- **Local runtime extensions are isolated.** No unrestricted arbitrary
  path/method `runtime.call` bridge belongs in this app or the Agent API. Any
  future node-local Unix-socket tool must stay separated, socket-validated,
  workload-token isolated and redacted.
- **Keep tests offline.** Fake the Agent API transport/client and use the
  official SDK's in-memory transport. Tests must not need a live stack.
- **Dependency names are exact.** The Agent contract's OpenAPI operationIds are
  the MCP tool names (`deployer.search_capabilities`,
  `deployer.describe_capability`, `deployer.invoke`).
