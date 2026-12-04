# 30 — Read-only MCP server

> **Status:** canonical
> **Answers:** how to run `@deployer/mcp`, which read-only tools it exposes, how
> they map onto the BFF, and why there are no mutation tools.

## 30.1 What it is

`apps/mcp` is an MCP server that lets an MCP client (a coding agent, an editor,
a chat client) read the Deployer platform over stdio. It is a **client of the
BFF**, exactly like the CLI and the dashboard:

```text
MCP client ──stdio JSON-RPC──▶ @deployer/mcp ──HTTPS GET──▶ BFF ──▶ services
```

It is not a second API, not a service, and not a control plane. The BFF remains
the only public HTTP surface and the only place that resolves a session, an API
key or an actor. The MCP server forwards the configured credential, shapes the
answer for a tool result, and stops there.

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
| `DEPLOYER_API_URL` | no | `http://127.0.0.1:3007` | BFF origin. Set it to the platform's public API origin in production, e.g. `https://api.example.com`. A base path is allowed. |
| `DEPLOYER_API_TOKEN` | **yes** | — | A bearer token or a `dk_…` API key. Sent as `Authorization: Bearer …`; a `dk_` key is also sent as `x-api-key` because that is the header Better Auth's API-key plugin reads. |
| `DEPLOYER_PROJECT_ID` | no | — | Default project for `services.list`, `deployments.list` and `domains.list` when the tool call omits `projectId`. |

The token is the only credential. There is **no cookie jar and no browser
session**: the server cannot log in, refresh a browser session or complete a
device grant. Acquire a token or an API key from the platform's access settings
(out of band) and pass it in the environment. Do not put it in the URL; the
config rejects credentials in `DEPLOYER_API_URL`.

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

Every tool is read-only, has a JSON Schema input and an explicit
`readOnlyHint: true` annotation. Unknown tools, unknown fields, wrong types,
missing required fields and out-of-range pages are rejected as JSON-RPC
`-32602` protocol errors **before** any upstream request is made.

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

## 30.4 Security and read-only guarantees

- **No mutation surface.** There is no create, update, delete, deploy, retry,
  rollback, restart, scale, exec or terminal tool. The transport only has
  authenticated `GET`s; `BffClient` exposes no POST/DELETE method.
- **The BFF remains the authority.** Every read is authorized by the BFF and the
  owning service against the presented credential. The MCP server does not
  widen access and does not bypass a refusal.
- **The token stays in the process.** It is only placed in the upstream request
  headers. It is never included in a tool result, an error message, a log line
  or `deployer.version`. Upstream error bodies are not echoed; statuses map to
  fixed sentences (401, 403, 404, 409, 429, 5xx).
- **Redirects are refused.** `fetch` uses `redirect: "error"`, so a redirect
  cannot carry the bearer token to a different host.
- **Input is validated first.** The JSON Schema subset in `src/validate.ts`
  rejects unknown fields and bad types/ranges before constructing a URL. Path
  segments are encoded.
- **No browser session, no cookie.** Even `deployer.health` (a public BFF route)
  sends the token so one configuration works for every tool.
- **Outputs are shaped, not dumped.** `deployments.logs` redacts and bounds;
  `domains.list` and the list tools report `notChecked` when an upstream section
  could not be read rather than confusing "unknown" with "empty".

## 30.5 What is deliberately missing

These are real gaps, not hidden endpoints:

| Missing | Why |
| --- | --- |
| `domains.get` / a standalone `GET /domains` | The BFF has no such route; domains live on project detail. |
| A true cursor or keyset page in the BFF | The BFF list procedures use offset pagination; `nextCursor` is a convenience encoding of the next offset. |
| Streaming deployment logs | The BFF exposes a poll-based log read and SSE for the dashboard; this server exposes only the bounded snapshot, not an MCP resource/stream. |
| Service detail by id as a tool | `services.list` covers the requested list family; a detail tool can be added when a consumer needs it, using the existing `GET /services/{serviceId}` route. |
| Deployment mutations | Out of scope by requirement: the server must stay read-only. |
| MCP resources/prompts | Only the tools capability is advertised; the server does not declare capabilities it does not serve. |

## 30.6 Implementation map

```text
apps/mcp/src/
  main.ts          stdio loop; config errors to stderr; stdout is protocol-only
  server.ts        JSON-RPC lifecycle + tools/list + tools/call
  config.ts        DEPLOYER_API_URL / DEPLOYER_API_TOKEN / DEPLOYER_PROJECT_ID
  bff-client.ts    authenticated GETs, timeout, redirect refusal, safe errors
  errors.ts        status → fixed safe sentence; no upstream body echo
  redact.ts        credential-shaped text removal
  validate.ts      the JSON Schema subset used by the tool definitions
  tools/           one file per read family; index.ts is the whole tool list
```

## 30.7 Tests

The suite runs without a live stack: a fake `fetch` plays the BFF, and every
tool family is exercised against its real route and query shape.

```bash
cd apps/mcp
bun run test
bun run lint
bun check --no-script
```

Covered: the initialize/tools-list handshake, all nine tools, unknown tool,
unknown field, range and missing-argument errors, upstream 401/500 mapping,
network failure mapping, missing token/bad URL config, and log redaction. The
tests assert that a token or an upstream secret-looking body never reaches a
tool result.
