# Outbound log drains

A log drain is an optional copy of deployment and service log lines to an operator's
HTTP endpoint. The local `deployment_logs` rows remain the record: a drain never
moves, replaces or deletes a local line.

The console page is `/settings/log-drains`. It is a platform-administrator surface;
both the BFF and the runtime check `superAdmin`/`admin` on every procedure.

## Where the lines come from

The source is the REAL persisted log path, not a second store and not the event
stream. `DeploymentRepository.insertLog` writes the row and the lifecycle outbox
event exactly as before. After the row commits it calls an optional
`DeploymentLogSink.record(...)` with the committed row plus the deployment's
project, service and environment. That call:

- only appends to a bounded in-process array (default capacity 5000);
- never awaits the network and never throws;
- is skipped entirely when no drain is configured.

A drain failure, a full queue, an unreachable destination or a failed delivery-row
write therefore cannot fail a deployment and cannot roll back a local log. Lines
dropped because the queue is full are counted and shown on the screen; the local
row is already durable.

The sink is wired in `DeploymentDomainModule`; the dispatcher is an ordinary Nest
provider with start/stop hooks, and the repository receives it through an optional
constructor argument (specs and other constructions still work without it).

## Destination formats

All destinations receive `POST` requests with `Content-Type: application/json`.
Only configured headers, the configured bearer token and three fixed transport
headers (`content-type`, `user-agent`, `accept`) are sent. Inbound platform
headers, mesh credentials and service tokens are never copied to an outbound
request.

### HTTP webhook (JSON)

`kind: webhook` posts one JSON object per batch:

```json
{
  "source": "deployer",
  "event": "log.batch",
  "drain": { "id": "…", "name": "Production logs" },
  "records": [
    {
      "id": "…",
      "deploymentId": "…",
      "serviceId": "…",
      "projectId": "…",
      "service": "api",
      "environment": "production",
      "level": "warn",
      "message": "container restarted",
      "phase": "deploy",
      "step": "start_container",
      "stage": "deploy",
      "timestamp": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```

### Loki push API

`kind: loki` posts the Loki push document to the saved URL (normally
`http(s)://loki:3100/loki/api/v1/push`):

```json
{
  "streams": [
    {
      "stream": { "service": "api", "environment": "production", "level": "warn" },
      "values": [
        ["1767225600123000000", "container restarted", { "deployment_id": "…" }]
      ]
    }
  ]
}
```

Lines are grouped by the low-cardinality `service`/`environment`/`level` label set.
`deployment_id`, `phase`, `step` and `stage` are structured metadata, not labels, so
a busy platform does not create a unique label per deployment.

### OTLP/HTTP JSON

`kind: otlp` posts OTLP logs to the saved endpoint (normally `.../v1/logs`). One
`resourceLogs` entry is emitted per service, with `service.name` and
`deployment.environment.name` resource attributes; deployment, service, project and
phase identifiers are log-record attributes. Severities map to OTLP numbers
(`debug` 5, `info` 9, `warn` 13, `error` 17). Timestamps are Unix nanoseconds.

## Filters

A drain stores five filters; every set filter must match (AND semantics):

| Filter | Match |
| --- | --- |
| `projectId` | the deployment's service's project UUID |
| `serviceId` | the deployment's service UUID |
| `environment` | the deployment's environment NAME, case-insensitive |
| `minLevel` | inclusive minimum (`debug` accepts everything) |
| `textPattern` | case-insensitive literal substring of message/service/environment/level/phase/step/stage |

`textPattern` is literal text, not a regular expression. That is deliberate: an
administrator-supplied regex on every log line would be a CPU/ReDoS surface, and the
screen says "Message contains".

An empty filter set matches every line. A partial filter set is normalized to the
defaults (`minLevel: info`, the rest null), so a row written by an older version
keeps working.

## Batching, retries and dead-lettering

- **Size:** a destination flushes when it has `batchSize` pending lines
  (1–1000, default 100).
- **Time:** it also flushes a partial batch when the oldest pending line is
  `flushIntervalMs` old (1000–300000 ms, default 5000).
- **Per destination:** batches for one destination are chained, so a slow or down
  destination cannot run parallel retry storms against itself. Other destinations
  continue independently.
- **Retries:** each batch creates one `log_drain_deliveries` row before its first
  request. A failure retries with bounded exponential backoff:
  `base × 2^(attempt-1)`, capped (default base 500 ms, cap 30 s, 4 attempts).
  Every attempt updates the row's count, last HTTP status and redacted error.
- **Dead-letter:** after the attempt cap the row becomes `dead-letter`. The lines
  remain in `deployment_logs`; only the outbound copy was lost. A test send uses the
  same adapter but one attempt and a `failed` row, never a retry chain.
- **Enable/disable:** a disabled drain keeps its configuration and history and stops
  receiving new lines. Pending lines for a drain disabled/deleted mid-batch are
  dropped rather than sent later.

The queue is in-process: a restart loses whatever was still queued, but never the
local log. The delivery ledger is durable.

## Security limits

- The destination URL must be `http` or `https`, with no embedded username or
  password. The platform's existing SSRF guard is applied at save AND at every send:
  loopback, private, link-local, CGNAT, mesh, metadata and otherwise non-public
  addresses are refused after resolution; every resolved answer must be public.
  `localhost` and internal-only suffixes are refused.
- A redirect is refused, never followed: the second hop was not validated.
- Custom header names must be RFC tokens; `Host`, `Content-Length`,
  `Transfer-Encoding` and the other hop-by-hop/proxy headers are refused. Header
  values may not contain CR/LF. At most 32 headers.
- Header values and the bearer token are encrypted at rest with the application's
  encrypted-column codec. Reads return only header names and `tokenConfigured`.
- Messages are bounded per line (32 KiB, with a truncation marker) and redacted
  before payload construction. The redactor covers bearer tokens, `key=value`
  secrets (`password`, `token`, `secret`, API/access keys, client secrets), common
  cloud/GitHub/GitLab/Slack key shapes, private-key blocks and credentials in URLs;
  the drain's own token/header values are replaced even if no pattern matches.
- Response bodies are read through a 16 KiB cap and only a short redacted snippet is
  stored in the delivery ledger. Request headers and query strings are never stored
  in an error.

### Redaction non-goals

Redaction is a safety net, not a DLP system. An application that prints an opaque
secret with no recognisable key (`the value is q8Zr…`) can still leak it. A drain
administrator chooses the destination; treat every drain as a read of the logs it
matches.

## Non-goals

- No drain for platform/API audit logs, container stdout tails or metrics (only the
  persisted deployment/service log path).
- No replay from the dead-letter ledger, no cross-process queue and no delivery
  guarantee across a restart.
- No exactly-once delivery across runtime replicas: each process forwards the lines
  it persisted, so a multi-replica runtime can send the same line more than once.
- No transform/template language and no field remapping.
- No fan-out through an external queue/broker; batching is per process.
- No arbitrary headers that change framing or the target connection.
