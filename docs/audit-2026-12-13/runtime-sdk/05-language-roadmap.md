# 05 — Language roadmap and shared protocol artifacts

> **Status:** plan. TypeScript is the only SDK started. No second SDK should
> begin until the OpenAPI contract, the normative protocol page and the
> conformance vectors from [02-transport-and-protocol](./02-transport-and-protocol.md)
> exist and the TypeScript SDK consumes them.

## 1. Why the order matters

The first non-TypeScript SDK is the real test of the protocol. If it needs a
special case, the protocol is wrong. The roadmap therefore starts with the two
languages that are cheapest to validate and most different from TypeScript:

- **Python** proves a dynamic runtime and a different HTTP client stack;
- **Go** proves a compiled runtime, native UDS and code generation.

Java/.NET prove the enterprise path. Rust is the candidate for a shared core.
PHP/Ruby are long-tail and only on named demand.

## 2. Shared artifacts (before SDK #2)

| # | Artifact | Why | Deliverable |
| --- | --- | --- | --- |
| 1 | **Normative protocol spec** | The wire cannot be an implementation detail | `docs/protocol/runtime-v1.md`: transport, paths, envelopes, errors, SSE, versioning, limits |
| 2 | **OpenAPI 3.1 document** | Unary calls need a machine-readable contract | Generated from the runtime Zod source; checked in; diff gate in CI |
| 3 | **JSON Schema bundle** | Codegen in languages without good OpenAPI 3.1 support | `protocol/schema/*.json`, generated from the same source |
| 4 | **Error taxonomy** | Every SDK maps errors the same way | `INVALID_ARGUMENT`, `UNAUTHENTICATED`, `PERMISSION_DENIED`, `NOT_FOUND`, `CONFLICT`, `FAILED_PRECONDITION`, `RESOURCE_EXHAUSTED`, `UNAVAILABLE`, `DEADLINE_EXCEEDED`, `INTERNAL`, `ABORTED`; each with `retryable` and `details` |
| 5 | **Version negotiation** | Old SDK + new agent must fail loudly | `X-Deployer-Runtime-Version` request/response; `GET /api/v1/meta` returns `minVersion`/`maxVersion`; `FAILED_PRECONDITION` with both |
| 6 | **Auth handshake** | Every SDK must authenticate the same way | Token file/env, `Authorization: Bearer`, audience, expiry, scope list; failure codes |
| 7 | **Conformance vectors** | The only cross-language compatibility guarantee | `protocol/vectors/*.json` + a runner CLI; see §5 |
| 8 | **Raw-protocol test** | Keeps "SDK-less works" true | CI job using `node:http` + `curl --unix-socket`, no SDK import |
| 9 | **Limits and lifecycle** | Socket clients must know when to close | Max body, stream buffer, heartbeat, reconnect/backoff, `close()` semantics |
| 10 | **Package naming/versioning** | Avoid another `@deployer/sdk` confusion | Names in §4; protocol major independent of SDK semver |

## 3. Language matrix

Scores: ● strong, ◐ workable, ○ weak/absent.

| Language | UDS HTTP | SSE | Codegen | Runtime fit | Effort | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| **TypeScript** | ● `node:http` `socketPath`; Bun `fetch({ unix })` | ● native `ReadableStream` | ● oRPC `OpenAPILink` + OpenAPI/JSON Schema | Node 20+, Bun | baseline | **P0** |
| **Python** | ● `httpx.HTTPTransport(uds=...)` | ● `httpx` streaming / `sseclient` | ● datamodel-code-generator | scripts, data/ML, ops | Low | **P1** |
| **Go** | ● `net.Dialer` + `http.Transport.DialContext` | ● `bufio.Scanner` | ● `oapi-codegen` | infra, controllers, CLI | Low | **P1** |
| **Java/Kotlin** | ◐ `UnixDomainSocketAddress` (Java 16+) but `HttpClient` has no socket factory; Netty/OkHttp domain socket | ● OkHttp/Netty SSE | ● openapi-generator | enterprise apps | Medium | **P2** |
| **.NET** | ● `SocketsHttpHandler.ConnectCallback` to `UnixDomainSocketEndPoint` | ● `HttpClient` streaming | ● NSwag/Kiota | enterprise apps | Medium | **P2** |
| **Rust** | ◐ `hyperlocal`/custom hyper connector | ◐ `eventsource-stream` | ◐ `progenitor`/openapi-generator | shared core, CLI, agents | Medium | **P3** |
| **PHP** | ● curl `CURLOPT_UNIX_SOCKET_PATH` | ◐ curl write callback | ◐ openapi-generator | long-tail web | High | **P4** |
| **Ruby** | ◐ `UNIXSocket` but no `Net::HTTP` UDS; hand-rolled HTTP or a gem | ◐ hand-rolled | ◐ openapi-generator | long-tail web | High | **P4** |
| **Deno** | ◐ `Deno.connect` only; no `node:http` parity | ◐ | ● | edge scripts | Medium | later |
| **Browser** | ○ no UDS | ● EventSource | ● | dashboards/embedded | separate gateway | later |

Notes:

- UDS path length is typically ~104 bytes on macOS and ~108 on Linux. Document a
  short path (`/run/deployer-runtime/runtime.sock`) and fail with a clear error.
- Windows named pipes are a separate transport. Do not advertise Windows until a
  named pipe implementation and tests exist.
- A remote (non-node) client needs an HTTPS/WebSocket gateway with the same
  protocol; that is a separate product, not a UDS shim.

## 4. Package names and registries

| Language | Package | Registry |
| --- | --- | --- |
| TypeScript | `@deployer/runtime-sdk` | npm |
| Python | `deployer-runtime` | PyPI |
| Go | `github.com/deployer/runtime-go` | Go modules |
| Java/Kotlin | `com.deployer:runtime-sdk` | Maven Central |
| .NET | `Deployer.Runtime` | NuGet |
| Rust | `deployer-runtime` | crates.io |
| PHP | `deployer/runtime` | Packagist |
| Ruby | `deployer-runtime` | RubyGems |

Rules:

- The product name is "Deployer Runtime SDK"; the package names follow the
  language convention, not the npm scope.
- Each package has its own semver; the protocol version is separate and is
  listed in the README ("SDK 0.3 supports runtime protocol v1").
- A protocol major bump requires a new spec directory (`runtime-v2`), not an
  in-place edit.
- Publish with provenance/signatures where the registry supports it.

## 5. Conformance suite

**Vectors are the contract.** Each vector is a JSON file:

```json
{
  "name": "logs-stream-resume",
  "request": {
    "method": "GET",
    "path": "/v1/logs/stream?level=info",
    "headers": { "accept": "text/event-stream", "last-event-id": "42" }
  },
  "response": {
    "status": 200,
    "headers": { "content-type": "text/event-stream" },
    "frames": [
      { "id": "43", "event": "log", "data": { "level": "info", "message": "ok" } },
      { "id": "44", "event": "heartbeat", "data": {} }
    ]
  }
}
```

Vector categories:

1. unary success, empty body, 204;
2. error mapping for every taxonomy code;
3. auth: missing token, expired, wrong audience, wrong deployment, missing scope;
4. version: missing header, too old, too new, `meta` negotiation;
5. pagination: first page, next cursor, invalid cursor, repeated cursor;
6. idempotency: same key returns the same result; different body with the same
   key returns `CONFLICT`;
7. unicode, emoji, NUL, very long strings;
8. 1 MiB and 8 MiB bodies (the limit and just over it);
9. SSE: split chunks, CRLF, multi-line `data`, comments, `retry:`, heartbeat,
   `Last-Event-ID` resume, resume beyond retention;
10. rate limit: `RESOURCE_EXHAUSTED` with `retryAfterMs`;
11. deadline: client timeout vs server timeout;
12. connection: ENOENT, ECONNREFUSED, EPIPE, half-close.

The runner:

```bash
deployer-runtime-conformance --server ./fake-agent --vectors ./protocol/vectors
```

- A reference fake agent (TS) and a per-language test harness.
- A language is "supported" only when every vector passes **and** the SDK can
  run against a real agent on a real node (nightly).
- The vectors are checked in; a spec change that alters bytes must update them
  in the same PR.

## 6. Implementation phases

### P1 — Python and Go (after the gate)

Python:

- `httpx` with a UDS transport; `httpx.stream` for SSE;
- dataclasses/pydantic models generated from JSON Schema;
- sync and async clients; `contextlib` cleanup;
- packaging with `py.typed`.

Go:

- `http.Client` with a `DialContext` that dials the socket;
- generated types with `oapi-codegen`; hand-written client for streaming;
- `context.Context` deadlines and cancellation;
- no cgo.

Both must pass the same vectors before they are announced.

### P2 — Java/Kotlin and .NET

- Java: OkHttp/Netty domain socket; Kotlin coroutines optional; one artifact.
- .NET: `SocketsHttpHandler.ConnectCallback`; `HttpClient` streaming; nullable
  reference types; one NuGet package.
- These are the enterprise languages; prioritize docs and examples over feature
  parity.

### P3 — Rust

- Evaluate `hyperlocal` or a small hyper connector.
- The goal is a **shared core** for the long-tail SDKs (PHP/Ruby) via FFI, not a
  standalone rewrite of every client.
- If the shared core is not viable, keep Rust as a native client only.

### P4 — PHP and Ruby

- Only on named demand.
- PHP: curl UDS + SSE callback; no async runtime assumption.
- Ruby: `UNIXSocket` + a minimal HTTP/1.1 parser or a gem that supports UDS;
  document the limitation.
- If the Rust shared core exists, bind to it instead of hand-rolling.

## 7. Governance

- **Protocol changes:** spec PR + vectors + TS SDK + at least one non-TS SDK
  update. A protocol change that only the TS SDK implements is not done.
- **Deprecation:** announce in the spec and the SDK README; keep the old path for
  at least one minor protocol version (target six months).
- **Versioning:** `runtime.v1` is frozen at 1.0; additive fields are allowed
  within v1; removing/renaming requires v2.
- **Security:** a CVE in one SDK is handled by that SDK's release; the protocol
  spec documents the required behavior so other SDKs can audit themselves.
- **Ownership:** the platform team owns the spec and the TS SDK; each language
  SDK has a named maintainer before it is announced.

## 8. Risks

| Risk | Mitigation |
| --- | --- |
| OpenAPI 3.1 codegen is uneven across languages | Generate 3.0.3-compatible JSON Schema for codegen; keep the 3.1 document for humans/tools; hand-write the thin client where needed |
| SSE parsers differ on chunk boundaries/CRLF | Vectors for split chunks, CRLF, multi-line data, comments; shared test cases |
| UDS is not portable to Windows | Named pipe transport is a separate project; do not claim support |
| Java/Ruby need custom HTTP-over-UDS | Budget the transport work explicitly; do not hide it in "SDK parity" |
| Protocol drift | Conformance suite + raw-protocol CI + spec PR rule |
| Eight SDKs is a maintenance tax | Start with three (TS/Python/Go); add a language only with a maintainer and demand |
| Package naming confusion with `@deployer/sdk` | One product name, one doc page, explicit "this is not the BFF client" |
| A leaked workload token | Short expiry, per-deployment binding, revocation on redeploy, scope minimization |

## 9. Evidence and sources

- Existing TS SDK patterns: `packages/sdk/src/{http,sse,streams,errors}.ts`.
- UDS support: Node `http.request({ socketPath })`; Bun `fetch({ unix })`;
  Python `httpx` UDS transport; Go `net.Dialer`; Java `UnixDomainSocketAddress`;
  .NET `SocketsHttpHandler.ConnectCallback`; PHP `CURLOPT_UNIX_SOCKET_PATH`;
  Ruby `UNIXSocket`; Rust `hyperlocal`.
- The research notes and URLs are in the audit working notes; the protocol page
  is the normative source once it exists.
