# @deployer/mcp

A stdio MCP server that is a client of the internal Deployer **Agent API**
(`apps/api/tier/agent`). It exposes a small generic capability gateway, read-only
resources and guided prompts. It is not an LLM runtime, does not call the BFF and
holds no database, Docker socket or browser session.

```bash
DEPLOYER_AGENT_API_URL=http://svc-agent:3114 \
DEPLOYER_API_TOKEN=dk_live_… \
bun --cwd apps/mcp run start
```

| Variable                 | Required | Purpose                                                                                                  |
| ------------------------ | -------- | -------------------------------------------------------------------------------------------------------- |
| `DEPLOYER_AGENT_API_URL` | no       | Agent API origin (default `http://127.0.0.1:3114`; compose `svc-agent` maps to `http://svc-agent:3114`). |
| `DEPLOYER_API_TOKEN`     | yes      | Bearer token or `dk_…` API key belonging to the caller.                                                  |

## Surface

Default MCP tools (official oRPC v2 `McpRegistrar` over the typed Agent client):

- `deployer.search_capabilities` → Agent API `capabilities.search` (read-only, non-destructive, idempotent, closed-world)
- `deployer.describe_capability` → Agent API `capabilities.describe` (read-only, non-destructive, idempotent, closed-world)
- `deployer.invoke` → Agent API `capabilities.invoke` (not read-only, destructive, non-idempotent, closed-world)

There are exactly these three MCP tools. The Agent API registry currently has
30 allowlisted capabilities. Individual capabilities (projects, services,
deployments, logs, diagnosis, planning, deployments/release-set writes, fleet,
previews, domains, environments, approvals, group settings schema, databases,
backups, audit, platform health) are discovered through `search_capabilities` /
`describe_capability`; they are not registered as separate MCP tools. Agent
workflows are not capabilities and are not discoverable through the gateway;
only `workflows.inspectProject` backs the `deployer://projects/{projectId}`
resource.

Writes are two-phase in the Agent API: invoke without `approve` returns a plan
and `planHash`, then invoke again with the same arguments, `approve: true` and
the matching `planHash` after operator confirmation. Plans are single-use,
actor/org-scoped and expire after five minutes. Approval decisions remain in the
dashboard; there are no approve/reject tools.

Resources (static):

- `deployer://projects` → capability `projects.list`
- `deployer://platform/health` → capability `platform.health`
- `deployer://approvals` → capability `approvals.list`
- `deployer://tools` → the three gateway tool definitions

Resources (templates):

- `deployer://projects/{projectId}` → workflow `inspectProject`
- `deployer://releases/{releaseId}` → capability `deployments.get`
- `deployer://release-sets/{releaseSetId}` → capability `releaseSets.get`
- `deployer://databases/{databaseId}` → capability `databases.get`
- `deployer://platform/metrics` is intentionally absent (deprecated; see below).

Prompts: `deploy-service` (`deployments.trigger` capability), `diagnose-release`
(`deployments.diagnose` capability using deterministic diagnosis rules),
`review-approvals` (`approvals.list` capability).

The protocol is handled by the official MCP TypeScript SDK
(`@modelcontextprotocol/server`); JSON-RPC is not hand-implemented. Local
node-agent Unix-socket tools are not present in this checkout and no
unrestricted runtime bridge is exposed.

## Deprecated MCP surface

These former MCP names/resources are not registered and must not be restored
without a real backing operation:

| Deprecated item                            | Classification              | Backing / note                                                                                                             |
| ------------------------------------------ | --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `metrics.summary`                          | Not backed                  | BFF-only dashboard composition; no Agent capability or client.                                                             |
| `deployer.version`                         | Not backed                  | Local server metadata only; use MCP `serverInfo`.                                                                          |
| `group.domains` (old MCP `groups.domains`) | Not backed                  | Project contract only; unimplemented `KNOWN_GAP`.                                                                          |
| `access.audit`                             | Backed under a current name | Covered by the current identity auth-audit capability `audit.list`; do not restore the old name (not old platform audit).  |
| `audit.verify`                             | Not backed                  | BFF/orchestrator-internal only; not reachable through the existing Agent API.                                              |
| `audit.retention`                          | Not backed                  | BFF/orchestrator-internal only; not reachable through the existing Agent API.                                              |
| `releaseSets.rollback`                     | Ambiguous                   | BFF multi-step composition over the reachable `deployments.rollback` capability; no set-level operation or Agent workflow. |
| `deployer://platform/metrics`              | Not backed                  | Same BFF-only metrics composition as `metrics.summary`.                                                                    |

Restored as current Agent API capabilities (no longer deprecated):
`previews.list` (fleet project previews; scope project, `project:read`, requires
a `projectId` UUID), `groups.schema` (old MCP `groups.settings`; project static
group settings schema, scope platform, `settings:read`) and `databases.backups`
(runtime backup executions; scope project, `project:read`, optional
`databaseId`/`limit`/`projectId` hint; the runtime enforces project membership
and operator access). The platform-level `backups.list` capability remains
separate.

## Operational assumptions

- **Agent API is a single replica with process-local state.** The orchestrator
  pins `svc-agent` to one replica (including with HA/Redis fan-out enabled), and
  the Agent API keeps its confirmation plan store, bounded capability audit trail
  and actor-claim replay guard in process memory. There is no HA or sticky
  failover: a plan approved on one process must hit the same Agent API process
  that issued it. A restart loses outstanding plans and in-memory audit entries.
  A manual scale/deploy override can still bypass the orchestrator pin; there is
  no runtime replica-count self-check yet.
- **Agent API is private-network only.** `svc-agent` publishes no host port and
  is reached only on the private platform network. The default
  `DEPLOYER_AGENT_API_URL=http://127.0.0.1:3114` works only when the MCP client
  runs locally, is attached to that network, or uses a private tunnel. Never
  expose the Agent API publicly. A remotely hosted MCP transport must
  authenticate each caller independently rather than sharing one process-wide
  credential.
- **Stdio host caveat.** This server is a stdio child of the local MCP client;
  it has no network listener of its own and inherits the host's network
  position. `DEPLOYER_API_TOKEN` comes from that connection's environment and
  is never shared across unrelated callers. Only MCP protocol messages go to
  stdout; diagnostics go to stderr.

## Build

```bash
bun --cwd apps/mcp run type-check
bun --cwd apps/mcp run test
bun --cwd apps/mcp run build   # dist/main.js
```

See `apps/doc/content/docs/guides/mcp.mdx` and
`docs/architecture/30-mcp-server.md` for configuration and the full safety model.
