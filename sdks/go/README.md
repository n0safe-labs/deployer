# Deployer Runtime API — Go SDK

Standard-library Go client for the Deployer Runtime API **v1** served by the
local node agent over a Unix socket. No third-party modules, no TCP, no
control-plane credentials: only the socket path and workload token.

Sibling of [`@deployer/runtime-sdk`](../../packages/runtime-sdk/README.md) and
the [Python SDK](../python/README.md); shares `protocol/openapi.json` and the
conformance vectors in `protocol/vectors/`.

## Usage

```go
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"

	runtimesdk "github.com/n0safe-labs/deployer/sdks/go"
)

func main() {
	client := runtimesdk.New(runtimesdk.Options{})
	defer client.Close()
	if !client.IsAvailable() {
		log.Fatal("not running on a Deployer runtime")
	}
	ctx := context.Background()
	info, err := client.Info(ctx)           // GET /api/v1/meta
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(info.ProtocolVersion, info.Features)
	me, err := client.Whoami(ctx)           // GET /api/v1/meta/whoami
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(me.ServiceID, me.Environment, me.Scopes)

	// Generic call; path may be /api/v1/... or relative /v1/...
	raw, err := client.Call(ctx, "GET", "/api/v1/config", runtimesdk.CallOptions{})
	_ = raw

	// SSE stream (logs.stream, config.watch, flags.watch, ...)
	stream, err := client.Stream(ctx, "/api/v1/logs/stream", runtimesdk.StreamOptions{
		Query: url.Values{"follow": {"false"}},
	})
	if err != nil {
		log.Fatal(err)
	}
	defer stream.Close()
	for {
		event, nextErr := stream.Next()
		if errors.Is(nextErr, io.EOF) {
			break
		}
		if nextErr != nil {
			log.Fatal(nextErr)
		}
		fmt.Println(event.Event, event.ID, event.JSON())
	}
}
```

Explicit configuration:

```go
client := runtimesdk.New(runtimesdk.Options{
	SocketPath: "/run/deployer-runtime/runtime.sock",
	TokenFile:  "/run/deployer-runtime-token/token",
	Timeout:    30 * time.Second,
})
```

Token precedence: `Options.Token`, then the token file (`Options.TokenFile`,
`DEPLOYER_RUNTIME_TOKEN_FILE`, fallback `/run/deployer-runtime-token/token`),
then `DEPLOYER_RUNTIME_TOKEN` only when the token file is unreadable or empty.
Deployer mounts the token directory read-only at
`/run/deployer-runtime-token` and sets
`DEPLOYER_RUNTIME_TOKEN_FILE=/run/deployer-runtime-token/token` (with the
previous credential at `/run/deployer-runtime-token/token.previous` for
rotation overlap; the client reads only the current file). The file is re-read
and trimmed on every call so token rotation is picked up without rebuilding the
client. The token is sent only as `Authorization: Bearer …` and redacted from
error messages/details.

## Errors

Every failure is `*runtimesdk.Error` with `Message`, `Code`, `Status`,
`Reason`, `Details`, `RequestID`, `Retryable`, and for transport failures
`Errno`/`SocketPath`. Canonical codes: `INVALID_ARGUMENT`, `UNAUTHENTICATED`,
`PERMISSION_DENIED`, `NOT_FOUND`, `CONFLICT`, `FAILED_PRECONDITION`,
`RESOURCE_EXHAUSTED`, `UNAVAILABLE`, `DEADLINE_EXCEEDED`, `INTERNAL`,
`ABORTED`. Missing platform (socket/token) returns `Code: "UNAVAILABLE"` with
`Reason: "missing-socket"` / `"missing-token"` before any I/O; `IsAvailable()`
is the synchronous hint.

## Conformance vectors

```go
run, err := runtimesdk.RunVectors(ctx, socketPath, runtimesdk.VectorRunOptions{
	Names:            []string{"auth-whoami-success", "unary-204"},
	IncludeFakeAgent: false,
})
```

`RunVectors` supports the unary/error/auth/socket subset (and SSE body
assertions). Vectors requiring fake-agent fixtures are `skip` (exit code 2)
unless `IncludeFakeAgent: true` is passed against a target implementing those
fixtures.

## Tests

```bash
cd sdks/go && go test ./...
```

Tests use an in-process `net.Listen("unix", ...)` HTTP server; no network or
external services are needed.
