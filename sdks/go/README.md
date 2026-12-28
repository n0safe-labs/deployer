# Deployer Runtime SDK for Go

Standard-library-only Go client for the Deployer Runtime API over a Unix domain
socket.

- SDK version: `0.1.0` (`runtime.SDKVersion`)
- Runtime protocol: v1 (`runtime.ProtocolVersion == 1`)
- Dependencies: Go standard library only (`go 1.22`)
- Platform: Unix domain sockets only; Windows named pipes are not implemented.

## Quickstart

```go
package main

import (
	"context"
	"fmt"
	"log"

	runtime "github.com/n0safe-labs/deployer/sdks/go"
)

func main() {
	client, err := runtime.NewClient(runtime.Options{})
	if err != nil {
		log.Fatal(err)
	}
	defer client.Close()

	if !client.IsAvailable() {
		log.Println("not running on Deployer; skipping runtime API calls")
		return
	}

	ctx := context.Background()
	who, err := client.Whoami(ctx)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(who.WorkloadID, who.ServiceID, who.DeploymentID)

	info, err := client.Info(ctx)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(info.ProtocolVersion, info.Features)

	services, err := client.Discovery.List(ctx)
	if err != nil {
		log.Fatal(err)
	}
	_ = services

	worker, err := client.Discovery.Resolve(ctx, "worker")
	if err != nil {
		log.Fatal(err)
	}
	_ = worker

	limit := 100
	page, err := client.Logs.Query(ctx, runtime.LogsQuery{Limit: &limit})
	if err != nil {
		log.Fatal(err)
	}
	_ = page

	snapshot, err := client.Metrics.Snapshot(ctx)
	if err != nil {
		log.Fatal(err)
	}
	_ = snapshot

	config, err := client.Config.Get(ctx)
	if err != nil {
		log.Fatal(err)
	}
	_ = config

	keys := "new-ui,billing"
	subjectID := who.ServiceID
	flags, err := client.Flags.Evaluate(ctx, runtime.FlagsQuery{Keys: &keys, SubjectID: &subjectID})
	if err != nil {
		log.Fatal(err)
	}
	_ = flags

	jobs, err := client.Jobs.List(ctx)
	if err != nil {
		log.Fatal(err)
	}
	if len(jobs.Jobs) > 0 {
		runsLimit := 10
		runs, err := client.Jobs.ListRuns(ctx, jobs.Jobs[0].ID, &runtime.JobRunsQuery{Limit: &runsLimit})
		if err != nil {
			log.Fatal(err)
		}
		_ = runs
	}

	key := "backup-2026-12-16"
	timeout := 120
	queued, err := client.Jobs.Enqueue(ctx, runtime.AppJobEnqueueBody{
		Command:        "bun run backup",
		Payload:        map[string]any{"dryRun": false},
		IdempotencyKey: &key,
		TimeoutSeconds: &timeout,
	})
	if err != nil {
		log.Fatal(err)
	}
	current, err := client.Jobs.Get(ctx, queued.ID)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(current.Status, current.Result, current.Error)
}
```

`NewClient` never dials the socket and never reads the token file. It returns an
error only for a negative `Options.Timeout`. Absent platform configuration is
reported by `IsAvailable()` and by typed errors on calls.

## Public API

Constants:

- `DefaultSocketPath = "/run/deployer-runtime/runtime.sock"`
- `DefaultTokenFile = "/run/deployer-runtime/token"`
- `DefaultTimeout = 30 * time.Second`
- `ProtocolVersion = 1`
- `SDKVersion = "0.1.0"`

Options and constructor:

```go
type Options struct {
	SocketPath string
	Token      string
	TokenFile  string
	Timeout    *time.Duration
}

func NewClient(opts Options) (*Client, error)
```

`Timeout == nil` uses `DefaultTimeout`; a pointer to `0` disables the header
timeout; a negative value is rejected by `NewClient`. A whitespace-only
`SocketPath` / `Token` / `TokenFile` is treated as unset (falling back to
environment/default), a Go zero-value tradeoff compared with the TypeScript
SDK's constructor error for blank options.

`Client`:

- `Close() error` — idempotent; cancels in-flight calls and streams, closes
  active response bodies and idle connections. Later calls return an aborted
  `*RuntimeError`; `IsAvailable()` becomes false.
- `IsAvailable() bool` — synchronous, never dials. False if closed, no socket
  was configured, declared protocol is not `1`, the path is not an existing
  Unix socket, or no token is resolvable right now.
- `Info(ctx) (*Info, error)` — `GET /api/v1/meta`
- `Whoami(ctx) (*Whoami, error)` — `GET /api/v1/meta/whoami`
- `Discovery.Resolve(ctx, name) (*Service, error)` — `GET /api/v1/discovery/services/{name}`;
  `name` is path-escaped, not client-validated.
- `Discovery.List(ctx) (*ServiceList, error)` — `GET /api/v1/discovery/services`
- `Config.Get(ctx) (*ConfigSnapshot, error)` — `GET /api/v1/config`
- `Flags.Evaluate(ctx, FlagsQuery) (*FlagsEvaluations, error)` — `GET /api/v1/flags`
  with optional `keys`/`subjectId` query parameters.
- `Jobs.List(ctx) (*JobsList, error)` — `GET /api/v1/jobs`
- `Jobs.ListRuns(ctx, id, *JobRunsQuery) (*JobRuns, error)` — `GET /api/v1/jobs/{id}/runs`;
  `id` is path-escaped, `limit` defaults to `50`, and the query is always sent.
- `Jobs.Enqueue(ctx, AppJobEnqueueBody) (*AppJob, error)` — `POST /api/v1/jobs`;
  durably enqueues a one-shot job for the token's service and returns the queued
  (or existing idempotent) row. `AppJobEnqueueBody` has `Command` (1..1024
  characters, required), `Payload map[string]any` (JSON object capped at 16 KiB
  serialized; nil sends `{}`), `IdempotencyKey *string` (1..200 characters,
  omitted when nil) and `TimeoutSeconds *int` (1..3600, omitted when nil; server
  default 60, TTL is timeout + 60 seconds grace). Invalid fields return a plain
  validation error before any I/O; the server caps active jobs at 100 per
  service (`409 CONFLICT`).
- `Jobs.Get(ctx, id) (*AppJob, error)` — `GET /api/v1/jobs/{id}`; `id` is
  path-escaped. Poll until `Status` is terminal (`succeeded`, `failed`,
  `cancelled` or `expired`); another service's job returns 404 `NOT_FOUND`.
  Both app-job procedures require the `jobs.run` workload-token scope.
- `Logs.Query(ctx, LogsQuery) (*LogsPage, error)` — `GET /api/v1/logs`
- `Logs.Stream(ctx, LogsStreamQuery) (*LogStream, error)` — opens
  `GET /api/v1/logs/stream` and returns an SSE stream.
- `Metrics.Snapshot(ctx) (*MetricsSnapshot, error)` — `GET /api/v1/metrics`

Query structs:

```go
type FlagsQuery struct {
	Keys      *string
	SubjectID *string
}

type JobRunsQuery struct {
	Limit *int
}

type LogsQuery struct {
	Limit *int
	Since *time.Time
}

type LogsStreamQuery struct {
	Tail  *int
	Since *time.Time
}
```

Nil fields are omitted so server defaults apply. `FlagsQuery.Keys` is at most
1000 characters and is sent as comma-separated; `FlagsQuery.SubjectID` is
`1..256` characters. `JobRunsQuery.Limit` must be `1..200`; nil defaults to
`50` and `limit` is sent on the wire. `LogsQuery.Limit` must be `1..2000`;
`LogsStreamQuery.Tail` must be `0..2000` (explicit `0` sends `tail=0`, meaning
no replay). Invalid ranges return a plain validation error before any I/O.
`Since` is sent as UTC ISO-8601 with milliseconds, e.g.
`2026-01-01T00:00:00.000Z`; convert an epoch timestamp with
`time.Unix(seconds, nanos)`.

Job schedules are read-only through this SDK (`Jobs.List` and `Jobs.ListRuns`);
the SDK cannot create, edit, pause or trigger a schedule. `Jobs.Enqueue` and
`Jobs.Get` are the one write surface: durable one-shot app jobs for the token's
own service, scoped by `jobs.run`, with optional per-service idempotency keys.
The returned job carries bounded `Result` (`exitCode`, `containerId`,
`durationMs`) and `Error` values only; container env and captured logs never
cross the wire.

Typed results (all fields are exported and JSON-tagged):

- `Info{ProtocolVersion, MinProtocolVersion, MaxProtocolVersion, Features}`
- `Whoami{WorkloadID, ServiceID, DeploymentID, ProjectID, Environment, Node, Scopes, ProtocolVersion}`
- `Service{Name, Endpoint, Healthy, Replicas, DeploymentID *string}`
- `ServiceList{Services []Service}`
- `ConfigVariable{Key, Source, Scope, Secret, Value *string}`
- `ConfigSnapshot{DeploymentID, ServiceID, ProjectID, Environment, EnvironmentID, EnvironmentName, EnvironmentKind, Variables []ConfigVariable, GeneratedAt}`
- `FlagEvaluation{Key, Value any, Kind, Source, Reason, FlagID *string, ScopeKind *string}`
- `FlagsEvaluations{Evaluations []FlagEvaluation, GeneratedAt}`
- `JobStep{Name, Image *string, Command *string, TimeoutSeconds *int}`
- `JobSchedule{ID, ServiceID, Name, Enabled bool, Kind, Expression, Timezone, Overlap, Command *string, Steps []JobStep, Retries int, PausedAt *string, PausedBy *string, MissedRunPolicy, RetryBackoffSeconds int, TimeoutSeconds int, TTLSeconds int, RowVersion int, Refusal *string, NextRunAt *string, CreatedAt, UpdatedAt}`
- `JobRun{ID, ScheduleID, Status, Trigger, Actor *string, ScheduledFor *string, Attempt int, HasLogs bool, StartedAt *string, FinishedAt *string, ExitCode *int, ContainerID *string, Error *string, CreatedAt}`
- `JobsList{Jobs []JobSchedule}`
- `JobRuns{Runs []JobRun}`
- `AppJob{ID, ServiceID, DeploymentID *string, Status, Command, Result any, Error *string, Attempt, MaxAttempts, TimeoutSeconds, TTLSeconds, CreatedAt, StartedAt *string, FinishedAt *string, ExpiresAt}`
- `LogLine{ID, ContainerID, ContainerName, At, Stream, Level, Text}`
- `LogsPage{Lines []LogLine, Truncated bool}`
- `ContainerMetrics{ContainerID, ContainerName, CPUUsage, MemoryUsage, MemoryLimit, At}`
- `MetricsSnapshot{Containers []ContainerMetrics, At}`

Unknown JSON fields are ignored; malformed or truncated JSON, missing required
fields, or wrong field types produce an HTTP-kind `*RuntimeError` with
`Code == "MALFORMED_RESPONSE"` and `Retryable == false`.

### Errors

All SDK errors are `*runtime.RuntimeError`:

```go
type RuntimeError struct {
	Kind            ErrorKind
	Message         string
	Status          int
	Code            string
	Details         any
	ORPCCode        string
	RequestID       string
	Retryable       bool
	Errno           string
	SocketPath      string
	Timeout         time.Duration
	ExpectedVersion string
	ActualVersion   string
	EnvVar          string
}
```

`Kind` is one of `KindHTTP` (`"http"`), `KindNetwork` (`"network"`),
`KindTimeout` (`"timeout"`), `KindAborted` (`"aborted"`), `KindProtocol`
(`"protocol"`), or `KindPlatformAbsent` (`"platform-absent"`). `Error()`
returns the redacted `Message`.

`Retryable` follows the TypeScript SDK default: network errors, HTTP `429`,
and `status >= 500` except `501` are retryable; timeout, abort, protocol,
platform-absent, malformed-response, and other HTTP errors are not. The SDK
never retries automatically. Inspect `Code`: do not retry
`WORKLOAD_TOKEN_SECRET_UNAVAILABLE` (HTTP 500) merely because its status is
500, since the node lacks a platform secret until an operator fixes it.

Redaction removes the exact token, `Bearer`/`Basic` credentials, and
`Authorization`/`x-api-key` header-style values from messages and recursively
from string values in `Details`. No raw response body or upstream cause is
retained. Client-side validation errors for out-of-range `Limit`/`Tail` are
plain `error` values, not `*RuntimeError`.

## Environment and token resolution

Environment variables are read once, when `NewClient` runs. Whitespace-only
values count as unset. Explicit options win over environment values.

| Setting | Precedence (highest first) | Notes |
| --- | --- | --- |
| Socket | `Options.SocketPath` > `DEPLOYER_RUNTIME_SOCKET` > `/run/deployer-runtime/runtime.sock` | The default path is not a platform declaration; `IsAvailable()` is false unless explicit or env supplied a socket. |
| Token | `Options.Token` > `DEPLOYER_RUNTIME_TOKEN` > token file > none | Never minted by the SDK. |
| Token file | `Options.TokenFile` > `/run/deployer-runtime/token` | Read on every request and on every `IsAvailable()` check, so rotation is picked up. Missing, unreadable, or empty file means no token, never an error. |
| Protocol | `DEPLOYER_RUNTIME_PROTOCOL` > `1` | Parsed like `Number.parseInt(value, 10)` (leading integer). Any declared value other than `1` or an unparsable value is a protocol error before I/O; absent means `1`. |
| Timeout | `Options.Timeout` > `30s` | Bounds response headers only. |

Guard order before any I/O: closed client -> aborted error; socket not
configured -> platform-absent error with `EnvVar == "DEPLOYER_RUNTIME_SOCKET"`;
protocol mismatch/unparsable -> protocol error; no token -> platform-absent
error with `EnvVar == "DEPLOYER_RUNTIME_TOKEN"`.

The socket path is validated before dialing: non-empty, absolute, no NUL byte,
not ending in `/`, and at most 100 UTF-8 bytes. Missing sockets map to
`ENOENT`, non-sockets to `ENOTSOCK`, invalid paths to `EINVAL`, and overlong
paths to `ENAMETOOLONG`.

## Streaming example

```go
stream, err := client.Logs.Stream(ctx, runtime.LogsStreamQuery{Tail: &tail})
if err != nil {
	// Non-2xx, validation, protocol, transport and content-type errors arrive here.
	return err
}
defer stream.Close()

for {
	line, ok, err := stream.Next()
	if err != nil {
		var rerr *runtime.RuntimeError
		if errors.As(err, &rerr) {
			// Mid-stream event: error has KindHTTP, Status 200 sentinel,
			// Retryable false, and redacted Code/Message/Details/ORPCCode.
			log.Printf("stream failed: kind=%s code=%s requestId=%s: %s",
				rerr.Kind, rerr.Code, rerr.RequestID, rerr.Message)
		}
		break
	}
	if !ok {
		// Clean end: event: close or explicit Close.
		break
	}
	fmt.Println(line.At, line.ContainerName, line.Text)
}
```

`Next()` returns `(line, true, nil)` for each log line and
`(LogLine{}, false, nil)` after a clean `event: close` or after `Close`.
Unexpected EOF before `close`/`error`, malformed JSON/frames, socket read
errors, caller cancellation, and client close return typed `*RuntimeError`
values; errors are never swallowed into a clean end. After an error or
`event: close`, the body is closed and later `Next()` calls return
`(LogLine{}, false, nil)`. `Close()` is idempotent and closes the body/cancels
the stream.

SSE behavior:

- Comments (`:` lines, including initial and 15 s keep-alives) and `id:`/`retry:`
  fields are ignored; `data:` lines are joined with `\n` and one leading space
  after `:` is stripped; `\r\n` and `\n` both work; a blank line dispatches.
- Default event is `message`; its data is a `LogLine` JSON object.
- `event: close` is a clean end (data optional).
- `event: error` data is the oRPC/OpenAPI error payload and becomes a
  `*RuntimeError` with `KindHTTP`, `Status: 200` (sentinel: headers were already
  sent), and `Retryable: false`.
- No automatic reconnect or resume: open a new stream with `since` and
  deduplicate by line `id`.

## Timeouts, cancellation and limits

- The SDK timeout bounds dialing and waiting for response headers. Once headers
  arrive, it does not cut an SSE body; stop streams with `Close()`, caller
  context cancellation, or `client.Close()`.
- A cancel of the caller's `context.Context` maps to `KindAborted`; a caller
  context deadline maps to `KindTimeout`; the SDK header timeout maps to
  `KindTimeout` with `Timeout` set and `Retryable == false`.
- The transport uses one `http.Transport` per client with `Proxy: nil`, a Unix
  `DialContext` that ignores the placeholder host, `DisableKeepAlives: true`,
  no cookies, no automatic credentials, and no redirects (a 3xx response
  becomes an HTTP-kind error).
- Every 2xx response, including SSE, must carry
  `X-Deployer-Runtime-Version: 1`; missing or different values produce a
  protocol error with `ExpectedVersion: "1"` and `ActualVersion` set to the raw
  value (or empty when missing).
- Response version 1 is frozen to additive changes: the only mutation
  procedure is `jobs.enqueue` (`POST /api/v1/jobs`), with `jobs.get` polling;
  there is no pagination/cursor, no `Last-Event-ID` resume, no level filter, no
  server deadline or rate limiting.
- `jobs.enqueue`: `command` 1..1024 characters; `payload` serialized <= 16384
  bytes; `idempotencyKey` 1..200 characters; `timeoutSeconds` 1..3600.
- `flags.evaluate` optional `keys` (max 1000 chars) and `subjectId` (`1..256` chars).
- `jobs.listRuns.limit`: `1..200`, default `50` (sent on the wire).
- `logs.query.limit`: `1..2000`, server default `300`.
- `logs.stream.tail`: `0..2000`, server default `200`; `0` replays nothing.
- The socket path budget is 100 UTF-8 bytes. `IsAvailable()` only stats the
  socket; it never connects.
- Only bodyless `GET` requests and `POST /api/v1/jobs` with a small JSON body
  are issued; the 16 MiB transport body limit is not reachable through this
  client.
