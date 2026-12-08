# 30 — MCP server

> **Status:** canonical
> **Answers:** how to run `@deployer/mcp`, which tools it exposes, how the
> read-only reads work, how the plan/approve deployment writes work, and why the
> surface stops where it does.

## 30.1 What it is

`apps/mcp` is an MCP server that lets an MCP client (a coding agent, an editor,
a chat client) read the Deployer platform and perform a deliberately small set
of deployment actions over stdio. It is a **client of the BFF**, exactly like the
CLI and the dashboard:

```text
MCP client ──stdio JSON-RPC──▶ @deployer/mcp ──HTTPS GET──────────────▶ BFF ──▶ services
                                             └─POST (approved plan only)─▶ BFF ──▶ services
```

It is not a second API, not a service, and not a replacement for the BFF. The
BFF remains the only public HTTP surface and the only place that resolves a
session, an API key or an actor. The MCP server forwards the configured
credential, shapes the answer for a tool result, and stops there.

Reads are always read-only. The only writes are `deployments.trigger`,
`deployments.rollback` and `deployments.scale`, and every one is two-phase: a
plan call reads the target and returns a hash, and a second call with
`approve: true` plus that hash performs the BFF write once.

The server has **no runtime dependencies** and implements the small JSON-RPC
subset it needs directly: `initialize`, `ping`, `tools/list` and `tools/call`
over newline-delimited JSON on stdio. Its protocol revision is
`2025-11-25`; it accepts `2025-06-18`, `2025-03-26` and `2024-11-05` as well
and answers any other requested version with `2025-11-25`. stdout carries
protocol messages only; all logging goes to stderr.

## 30.2 Configuration

The server reads its settings once at startup. A missing token is fatal and is
reported on stderr before the first request.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DEPLOYER_API_URL` | no | `http://api.deployer.localhost` | BFF origin. Set it to the platform's public API origin in production, e.g. `https://api.example.com`. A base path is allowed. A `native` stack uses `http://127.0.0.1:3007`. |
| `DEPLOYER_API_TOKEN` | **yes** | — | A bearer token or a `dk_…` API key. Sent as `Authorization: Bearer …`; a `dk_` key is also sent as `x-api-key` because that is the header Better Auth's API-key plugin reads. |
| `DEPLOYER_PROJECT_ID` | no | — | Default project for `services.list`, `deployments.list` and `domains.list` when the tool call omits `projectId`. |

The token is the only credential. There is **no cookie jar and no browser
session**: the server cannot log in, refresh a browser session or complete a
device grant. Acquire a token or an API key from the platform's access settings
(out of band) and pass it in the environment. Do not put it in the URL; the
config rejects credentials in `DEPLOYER_API_URL`.

The token's access is the whole authorization story for reads and writes. The
server never widens it, and a BFF refusal (401, 403, 409, 429) reaches the tool
result as a fixed safe sentence.

`DEPLOYER_API_URL` must be an absolute `http`/`https` URL with no embedded
credentials. A trailing slash is removed.

### Running it

```bash
# From the repository root
DEPLOYER_API_URL=https://api.example.com \
DEPLOYER_API_TOKEN=dk_… \
bun run --cwd=apps/mcp start
```

Or point an MCP client at the entrypoint directly:

```json
{
  "mcpServers": {
    "deployer": {
      "command": "bun",
      "args": ["/srv/deployer/apps/mcp/src/main.ts"],
      "env": {
        "DEPLOYER_API_URL": "https://api.example.com",
        "DEPLOYER_API_TOKEN": "dk_…",
        "DEPLOYER_PROJECT_ID": "optional-default-project-id"
      }
    }
  }
}
```

The exact config file differs per client; the `command`/`args`/`env` shape is
the stdio convention. Use an absolute path to the checkout in `args`.

## 30.3 Tools

Every tool has a JSON Schema input. Unknown tools, unknown fields, wrong types,
missing required fields and out-of-range pages are rejected as JSON-RPC
`-32602` protocol errors **before** any upstream request is made.

### Read tools

Every read tool has `readOnlyHint: true` and its only upstream verb is an
authenticated `GET`.

| Tool | Inputs | BFF read |
| --- | --- | --- |
| `projects.list` | `search?`, `limit?` (1–100), `offset?` | `GET /projects` |
| `services.list` | `projectId?`, `limit?`, `offset?` | `GET /services`; with a project scope, `GET /projects/{projectId}` and its `services` |
| `deployments.list` | `serviceId?`, `projectId?`, `environment?`, `status?`, `cursor?`, `limit?`, `offset?` | `GET /releases` |
| `deployments.get` | `id` | `GET /releases/run/{id}` |
| `deployments.logs` | `id`, `limit?` (1–500), `level?`, `phase?` | `GET /releases/run/{id}/logs` |
| `fleet.nodes` | — | `GET /fleet/overview` |
| `domains.list` | `projectId?` | `GET /projects/{projectId}` for one project; without a scope, the project list plus one detail read per visible project, four at a time |
| `deployer.health` | — | `GET /health/platform` |
| `deployer.version` | — | none (local) |

### Write tools

Every write tool has `readOnlyHint: false` and `destructiveHint: true`. A call
without `approve` is a **plan**: it reads target facts and returns a hash, but
performs no write. A call with `approve: true` and the matching `planHash`
performs exactly one `POST`.

| Tool | Inputs | BFF write |
| --- | --- | --- |
| `deployments.trigger` | `serviceId`, `environmentId?`, `branch?`, `commit?` (→ `commitSha`), `tag?`, `approve?`, `planHash?` | `releases.trigger` → `POST /releases` with `{ serviceId, environmentId?, branch?, commitSha?, tag? }` |
| `deployments.rollback` | `releaseId`, `targetId`, `reason?`, `approve?`, `planHash?` | `releases.rollback` → `POST /releases/run/{releaseId}/rollback` with `{ targetId, reason? }` |
| `deployments.scale` | `serviceId`, `replicas` (0–100), `approve?`, `planHash?` | `serviceRuntime.scale` → `POST /services/{serviceId}/runtime/scale` with `{ replicas }` |

`deployments.trigger` accepts at most one of `branch`, `commit` or `tag`; tag and
branch become the same runtime source ref. Omitting `environmentId` means the
BFF's documented production default.

`deployments.rollback` reads both releases before planning and reports whether
the source and target share a service and environment. The runtime still decides
whether the rollback is allowed; the MCP server does not add a bypass.

`deployments.scale` is service-scoped: the plan reports the service's currently
stored replica count and the requested count. It does not invent an environment.

Two naming facts matter:

- **A deployment is the BFF's release.** The runtime calls one attempt to put a
  service into an environment a deployment; the operator-facing BFF calls it a
  release. `deployments.*` keeps the requested vocabulary and calls the real
  `/releases` routes. It does not invent `/deployments` endpoints.
- **There is no standalone domains route.** Project domains are part of
  `GET /projects/{projectId}`. `domains.list` therefore composes that real read
  and annotates each row with `projectId`/`projectName`. With no project scope it
  walks the visible projects in bounded waves and names the projects it could
  not read in `notChecked` instead of returning a misleading empty list.

Pagination is offset-based upstream. `deployments.list` accepts either `offset`
or an opaque `cursor` returned as `nextCursor`; the cursor is just an encoded
offset, not a new BFF capability. Use one or the other, never both.

`deployments.logs` is a **bounded tail**, not a stream: the BFF caps the window
at 500 lines. The tool additionally caps each line at 8,000 characters and
redacts credential-shaped text (`Bearer …`, `dk_…`, JWTs, `token=…`,
`password=…`, and similar) before returning it. It sets `redacted`/`truncated`
when either happened. No secret values are returned by design; the BFF's
authorization still decides which deployment's logs the token may read.

## 30.4 Two-phase write protocol

### Plan

Call a write tool without `approve` (or with `approve: false`). The server:

1. validates the arguments against the tool schema;
2. reads the target facts from the BFF (`GET /services/…`,
   `GET /services/…/environments`, or `GET /releases/run/…`);
3. normalizes the action and computes a stable SHA-256 `planHash`;
4. stores the plan in memory with a five-minute expiry;
5. returns the plan. **No POST is made.**

A plan result looks like this (values abbreviated):

```json
{
  "mode": "plan",
  "tool": "deployments.trigger",
  "summary": "Deploy service api (s1) to production. Source: branch main. This environment requires approval; the runtime may park the release as awaiting_approval.",
  "target": {
    "service": {
      "id": "s1",
      "name": "api",
      "projectId": "p1",
      "projectName": "Shop"
    },
    "image": "ghcr.io/acme/api:1.2.3",
    "environment": {
      "id": "env-prod",
      "name": "production",
      "requireApproval": true,
      "resolved": true
    },
    "source": { "branch": "main", "commit": null, "tag": null }
  },
  "request": {
    "procedure": "releases.trigger",
    "method": "POST",
    "path": "/releases",
    "body": { "serviceId": "s1", "branch": "main" }
  },
  "planHash": "64-lowercase-hex-characters",
  "createdAt": "2026-12-04T10:00:00.000Z",
  "expiresAt": "2026-12-04T10:05:00.000Z",
  "expiresInSeconds": 300,
  "next": "No write was made. To execute exactly this action, call deployments.trigger again with approve: true and planHash: \"…\" before 2026-12-04T10:05:00.000Z."
}
```

The plan exposes only ids, names, image, environment and action facts. It never
includes the credential, a provider config, environment variable values or a raw
BFF response body.

### Execute

Call the same tool again with the original action arguments, `approve: true`,
and the `planHash`:

```json
{
  "serviceId": "s1",
  "branch": "main",
  "approve": true,
  "planHash": "64-lowercase-hex-characters"
}
```

The server recomputes the hash from the current arguments, finds the plan, checks
that it is live and belongs to this tool, consumes it, and only then calls the
BFF. The result wraps the write's own answer:

```json
{
  "mode": "executed",
  "tool": "deployments.trigger",
  "planHash": "64-lowercase-hex-characters",
  "summary": "Deploy service api (s1) to production. Source: branch main. This environment requires approval; the runtime may park the release as awaiting_approval.",
  "target": { "…": "the same target facts the plan showed" },
  "request": {
    "procedure": "releases.trigger",
    "method": "POST",
    "path": "/releases",
    "body": { "serviceId": "s1", "branch": "main" }
  },
  "result": {
    "releaseId": "r9",
    "status": "awaiting_approval",
    "awaitingApproval": true,
    "message": "Waiting for a production approval."
  }
}
```

A rollback result carries the new `releaseId` and the BFF's message. A scale
result carries `serviceId`, `serviceName`, the requested `replicas`, the
`runningReplicas` the engine reported, and the BFF's message.

### Plan rules

- **The hash is stable.** It is SHA-256 over canonical JSON of the tool name and
  the normalized action. Object key order does not matter; `approve` and
  `planHash` are not part of the action.
- **One plan, one write.** Executing consumes the plan. Replaying the same hash
  is refused and writes nothing.
- **Same arguments.** Changing any action field while reusing an old hash is a
  mismatch and is refused before the BFF is called.
- **Short-lived and in-memory only.** Plans expire after five minutes (300
  seconds), never touch disk, and disappear when the server process exits. The
  store is bounded to 128 plans.
- **No plan, no write.** A missing `planHash`, an unknown hash, an expired plan,
  a mismatched action or `approve` without a hash all return a safe tool error.
  A `planHash` supplied without `approve: true` is refused rather than executed.
- **BFF failures propagate.** A 401, 403, 409, 429 or 5xx during execution is
  reported by the same fixed safe sentences as a read failure; the upstream body
  is never echoed.

### Approval is still the BFF's and the runtime's

The MCP server does not implement an approval gate. The BFF and the owning
runtime decide whether the caller may trigger, roll back or scale. In
particular, a production release may come back from `releases.trigger` as
`status: "awaiting_approval"`; the execute result then says
`awaitingApproval: true` and reports the BFF's message. The release stays parked
until a person decides it in the dashboard. The MCP server never auto-approves
it and never retries around the gate.

## 30.5 Security and safety guarantees

- **Reads stay read-only.** No read tool can turn an upstream reply into a write.
  `BffClient` offers `getJson` and one `postJson`; only an executed plan reaches
  `postJson`.
- **The BFF remains the authority.** Every read and write is authorized by the
  BFF and the owning service against the presented credential. The MCP server
  does not widen access and does not bypass a refusal, a role, a state machine or
  a production approval gate.
- **The token stays in the process.** It is only placed in the upstream request
  headers. It is never included in a tool result, an error message, a log line
  or `deployer.version`. Upstream error bodies are not echoed; statuses map to
  fixed sentences (401, 403, 404, 409, 429, 5xx).
- **Redirects are refused.** `fetch` uses `redirect: "error"`, so a redirect
  cannot carry the bearer token to a different host.
- **Input is validated first.** The JSON Schema subset in `src/validate.ts`
  rejects unknown fields and bad types/ranges before constructing a URL or a
  body. Path segments are encoded.
- **Plan output is narrow.** Target facts are ids, names, image, environment and
  action facts. Credential-shaped text in free-form fields is refused, and names,
  images and messages are redacted before they reach a result.
- **No browser session, no cookie.** Even `deployer.health` (a public BFF route)
  sends the token so one configuration works for every tool.
- **Outputs are shaped, not dumped.** `deployments.logs` redacts and bounds;
  `domains.list` and the list tools report `notChecked` when an upstream section
  could not be read rather than confusing "unknown" with "empty".

## 30.6 What is deliberately missing

These are real gaps, not hidden endpoints:

| Missing | Why |
| --- | --- |
| `releases.approve` / `releases.reject` tools | The BFF routes exist and would still delegate the runtime's no-self-approval and required-role checks. This slice deliberately does not expose them: one process-wide MCP token cannot add the per-human identity assurance an approval decision deserves. Approval decisions stay in the dashboard; `deployments.trigger` reports a parked release. |
| `releases.cancel`, `releases.retry`, `releases.promote` | Real BFF writes, but outside this slice. Add them only with the same two-phase plan/approve protocol and the same approval-preservation rule. |
| `domains.get` / a standalone `GET /domains` | The BFF has no such route; domains live on project detail. |
| A true cursor or keyset page in the BFF | The BFF list procedures use offset pagination; `nextCursor` is a convenience encoding of the next offset. |
| Streaming deployment logs | The BFF exposes a poll-based log read and SSE for the dashboard; this server exposes only the bounded snapshot, not an MCP resource/stream. |
| Service detail by id as a tool | `services.list` covers the requested list family; a detail tool can be added when a consumer needs it, using the existing `GET /services/{serviceId}` route. |
| MCP resources/prompts | Only the tools capability is advertised; the server does not declare capabilities it does not serve. |

## 30.7 Implementation map

```text
apps/mcp/src/
  main.ts          stdio loop; config errors to stderr; stdout is protocol-only
  server.ts        JSON-RPC lifecycle + tools/list + tools/call; owns the plan store
  config.ts        DEPLOYER_API_URL / DEPLOYER_API_TOKEN / DEPLOYER_PROJECT_ID
  bff-client.ts    authenticated GETs + approved POSTs, timeout, redirect refusal, safe errors
  errors.ts        status → fixed safe sentence; no upstream body echo
  redact.ts        credential-shaped text removal
  validate.ts      the JSON Schema subset used by the tool definitions
  plans.ts         stable SHA-256 action hash + in-memory, single-use plan store
  tools/           one file per read family and tools/writes.ts for the three writes
```

## 30.8 Tests

The suite runs without a live stack: a fake `fetch` plays the BFF, and every
tool family is exercised against its real route, query and body shape.

```bash
cd apps/mcp
bun run test
bun run lint
bun check --no-script
```

Covered: the initialize/tools-list handshake, all nine read tools, the three
write tools, unknown tool, unknown field, range and missing-argument errors,
upstream 401/500 mapping, network failure mapping, missing token/bad URL config,
and log redaction. The write tests additionally cover plan-only reads (no POST),
plan/execute with a stable hash, changed arguments, a missing `approve`, a
missing or unknown hash, expiry, single-use plans, in-memory isolation between
server instances, production approval parking, exact rollback and scale bodies,
BFF 401/403/409 propagation, plan redaction, and the advertised write schemas.
The tests assert that a token or an upstream secret-looking body never reaches a
tool result.
