# @deployer/mcp

A stdio MCP server over the Deployer BFF. It exposes reads, two-phase writes,
read-only resources and guided prompts. It is a client of the BFF and holds no
database, Docker socket or browser session.

```bash
DEPLOYER_API_URL=https://deployer.example.com \
DEPLOYER_API_TOKEN=dk_live_… \
bun --cwd apps/mcp run start
```

| Variable              | Required | Purpose                                               |
| --------------------- | -------- | ----------------------------------------------------- |
| `DEPLOYER_API_URL`    | no       | BFF origin (default `http://api.deployer.localhost`). |
| `DEPLOYER_API_TOKEN`  | yes      | Bearer token or `dk_…` API key.                       |
| `DEPLOYER_PROJECT_ID` | no       | Default project for list reads.                       |

## Surface

Reads: projects, services, deployments (releases), logs, diagnosis, fleet,
domains, approvals, release sets, previews, environment variables, metrics,
group settings/domains, platform/access audit, databases, backups, health.

Writes are two-phase — a plan without `approve`, then `approve: true` plus the
live `planHash`: `deployments.trigger`, `rollback`, `scale`, `cancel`, `retry`,
`promote`, `releaseSets.create` and `releaseSets.rollback`.

Approval decisions are deliberately absent. A process-wide MCP token cannot
supply the operator identity and step-up proof a decision needs; `approvals.list`
only reads what is waiting.

Resources: `deployer://projects`, `deployer://projects/{projectId}`,
`deployer://releases/{releaseId}`, `deployer://release-sets/{releaseSetId}`,
`deployer://databases/{databaseId}`, `deployer://platform/health`,
`deployer://platform/metrics`, `deployer://approvals`, `deployer://tools`.

Prompts: `deploy-service`, `diagnose-release`, `review-approvals`.

The expanded surface uses `@deployer/sdk`; the original narrow read transport
remains for the tools that predate it.

## Build

```bash
bun --cwd apps/mcp run build   # dist/main.js
```

See `apps/doc/content/docs/guides/mcp.mdx` for the client configuration and the
full safety model.
