# Transport & streaming review — completed features (2026-12-08)

Branch `rewrite-v3`, shared working tree. Read-only static review of the four
completed feature slices; no app or test run. Only the listed paths were inspected.

The tree moved during the review: the four features landed in commits `e7eff0665`
(requests, webhooks, secrets providers), `9ffb8d1b6` (database import) and `d2759f3df`
(notifications), and `01a8da306` added the transport standard. This report reflects the
committed feature state plus the working-tree deltas visible while reviewing.

Review rule: [`docs/architecture/transport-standard.md`](../architecture/transport-standard.md)
— "live means stream", `logs.stream` for container logs, and no polling where a stream
exists (§1, §2).

## Verdict

| Feature | P0 | P1 | P2 | Headline |
|---|---:|---:|---:|---|
| Notifications | 1 | 3 | 2 | Web-push is an unguarded SSRF sink; channel tests outlive the BFF deadline |
| Requests | 0 | 0 | 2 | Batch-only collector polls Docker where a follow stream exists; no live screen |
| Secrets providers | 0 | 1 | 4 | Live probes outlive the BFF deadline; provider HTTP duplicates `SafeHttp` |
| Database import | 0 | 1 | 2 | 7 MiB import runs inside a 15 s RPC; abort leaves the ledger `running` |

### Axis coverage

| Feature | (a) polling | (b) HTTP transport | (c) helper reuse | (d) secrets | (e) streaming | (f) tests |
|---|---|---|---|---|---|---|
| Notifications | none — OK | N2, N3, N4 | N4 | N5 | n/a (configuration/ledger) | N6 |
| Requests | R1 | OK (reads bounded) | OK | OK (path/JWT redaction) | R2 | OK |
| Secrets providers | none — OK | S1, S2 | S2, S3, S4 | sealed — OK | n/a | S5 |
| Database import | none — OK | D1, D2 | D2 | OK (redacted) | D1 | D3 |

## Notifications (`shared/core/modules/notifications`, identity push, BFF integrations/on-call, dashboard)

### N1 — P0 — Web-push accepts any HTTPS URL and posts to it

`pushRules.assertUsableEndpoint` only tests `^https://[^\s]+$`
(`apps/api/tier/identity/src/modules/push/domain/push.rules.ts:12-34`). No DNS
resolution, private-range check, or metadata block runs before
`webpush.sendNotification` (`apps/api/tier/identity/src/modules/push/services/push.service.ts:345-379`).
The endpoint is caller-supplied at `push.subscribe`, and any authenticated user can
trigger a send to their own device via `push.sendTestNotification`
(`.../push/controllers/push.controller.ts:119-132`). The push service's response body is
copied into the returned `reason` (`push.service.ts:128-143`, `:403-415`), so
`https://<internal-host>/...` can become a read-back SSRF: the attacker registers the
endpoint, calls the test, and reads up to 200 characters of the internal response.

**Use:** `assertSafeNotificationUrl` (`shared/.../notifications/ssrf.ts:103-158`) at
both subscribe and send, and pin the checked address with the existing
`pinnedWebhookLookup` (`tier/runtime/.../webhooks/webhooks.target.ts:94-128`, lift it
to `shared` if identity must not depend on runtime). Do not echo the provider's raw
body to the subscriber.

### N2 — P1 — Push transport has no deadline, cap, or cancellation

`sendToUsers` loops devices sequentially and calls `web-push` without its `timeout`
option (`push.service.ts:345-357`, `:359-379`); `web-push` only installs a socket
timeout when `options.timeout` is provided. A hostile or wedged endpoint can hold the
notification consumer or an escalation pass, and `Effect.tryPromise` passes no abort
signal. Response bodies are buffered by the library with no app-side cap.

**Use:** pass `timeout: 10_000`, discard/limit the response body, run devices with the
same bounded concurrency the dispatcher already uses (`Effect.forEach(..., { concurrency: 4 })`,
`shared/.../notifications/dispatcher.ts:290-303`), and abort on interruption.

### N3 — P1 — Channel tests are synchronous over a 15 s BFF deadline

`postJson` allows 3 attempts × 10 s plus backoff (`shared/.../notifications/channels/http.ts:21-25`,
`:112-129`), i.e. ~31 s worst case; SMTP has its own 10 s per phase. The integrations
module uses the global 15 s registry (`apps/api/tier/bff/src/modules/integrations/integrations.module.ts:24-28`),
so `channelTest` (`.../integrations/services/notifications.service.ts:307-330`) can
time out at the BFF while identity is still sending and then writing the ledger row.
"Test all channels" awaits each channel in series
(`apps/dashboard/src/app/(app)/settings/integrations/notifications/page.tsx:161-176`),
so a slow target makes the button wait N × 15 s.

**Use:** a module-local `new ServiceClientRegistry({ timeoutMs: 120_000 })` (precedent:
`apps/api/tier/bff/src/modules/backups/backups.module.ts:22-27`) or, better, make the
test a job the delivery ledger already models; cap the adapter to one attempt for a
test.

### N4 — P1 — The SSRF guard still has the documented rebinding hole

`assertSafeNotificationUrl` resolves, then `postJson` fetches
(`shared/.../notifications/ssrf.ts:13-17`, `.../channels/http.ts:82-94`). A hostile
DNS server can answer public for the check and private for the connection; the code
itself calls this out as a ceiling. The repo already ships the closing primitive.

**Use:** `SafeHttpClient` / `SafeHttp` (`packages/effect/infra/src/net/safe-http-client.ts:17-31`,
`.../safe-http/safe-http.ts:12-19`): resolve once, validate every answer, connect to the
validated address, re-validate redirects, cap bytes. `docs/audit-2026-10-25/effect-layers-catalog.md:100`
already maps `SafeHttp` to OBS-019 (notification channels).

### N5 — P2 — Apprise destination URLs are credentials in a non-secret column

`config.urls` is declared NON-SECRET (`packages/contracts/identity/modules/push/channels.ts:42-57`),
stored in the plain `config` jsonb (`shared/.../notifications/repository.ts:72`), returned
wholesale by the read (`shared/.../notifications/channels-service.ts:139`), and posted to
Apprise (`.../channels/providers.ts:399-410`). Apprise destinations are often credential
URLs (`pagerduty://token`, `mailto://user:pass@...`), and the UI explicitly invites them
(`apps/dashboard/src/domains/integrations/components/channel-sheet.tsx:600-607`). Any
`push:stats` reader can then retrieve another operator's destination secrets.

**Use:** move these URLs to a sealed field (the existing `secrets` JSON blob or a dedicated
sealed column), or reject credential-bearing schemes and keep them out of read views.

### N6 — P2 — Loose tests around the security properties

`channels/http.spec.ts:20-108` covers retry/redirect/IP-refusal but never the 10 s
timeout, the 16 KiB response cap, or re-validation after a retry. The "without leaking a
credential" BFF test asserts `SUPERSECRET` is absent from a fixture that contains no secret
(`apps/api/tier/bff/src/modules/integrations/services/notifications.service.spec.ts:15-31`,
`:98-116`). `push.rules.spec.ts:14-32` only rejects bad schemes; no `https://10.x`,
`https://169.254.169.254`, or `https://localhost` case exists.

**Coverage note:** the BFF on-call service reads `OnCallRepository` in-process
(`apps/api/tier/bff/src/modules/on-call/services/on-call.service.ts:1-40`); there is no
service-to-service transport or outbound HTTP on that path, so it has no transport finding.
Identity push is covered by N1/N2; SMTP by the "already good" list.

## Requests (`runtime/modules/requests`, BFF requests, dashboard requests)

### R1 — P2 — The collector polls Docker logs where a follow stream exists

The collector wakes every 10 s (`runtime/.../requests/requests.types.ts:13`,
`.../services/requests-collector.service.ts:83-100`), discovers the ingress twice per tick
(`.../traefik-access-log.source.ts:171-206`), and calls `docker.logs.read` for a bounded
tail (`:200-206`). `DockerEngine.logs.stream` already provides `follow: true`, passes
`since`/`until`, and releases the connection when stopped
(`packages/docker/src/engine/containers/logs.ts:27-30`, `:99-104`); the transport standard
names it explicitly (`docs/architecture/transport-standard.md:27-30`, table row `:44`).
Cost today: two discovery passes and seven Docker API calls per 10 s
(`findIngress` does two lists plus an inspect, then `read` repeats it and reads logs), plus
up to 10 s latency.

**Use:** subscribe to `docker.logs.stream(id, { follow: true, since, tail })`, reconnect
with a bounded schedule, and feed the same parser/store. Keep the periodic prune, not a
periodic read.

### R2 — P2 — The screen is manual-refresh only while a live pattern exists

`apps/dashboard/src/domains/requests/hooks.ts:10-24` deliberately has no polling and no
stream; the table is refreshed by a button. The transport standard puts log-like data on a
stream (`docs/architecture/transport-standard.md:14-18`, table row `:44`), and the repo
already has the real-time pattern for exactly this shape: a streamed oRPC procedure
(`packages/contracts/bff/modules/service-observability.ts:171-180`) consumed with
`orpcClient...stream.subscribe` and an `AbortController`
(`apps/dashboard/src/domains/service-config/observability-hooks.ts:89-132`). If "live
requests" is in scope, reuse that pattern (or the new `liveOrpc` observable-query helper)
for a streamed request feed; if not, keep the current documented manual behaviour and do
not add a hidden timer.

## Secrets providers (`runtime/modules/secrets-providers`, BFF, dashboard)

### S1 — P1 — Live probes outlive the BFF's 15 s deadline

The provider transport allows 15 s per request (`runtime/.../secrets-providers/provider-http.ts:15`).
Vault test does `lookup-self` then `sys/health` sequentially (`.../vault.client.ts:248-261`);
Infisical test may log in and list (`.../infisical.client.ts:253-274`). The BFF module uses
the global 15 s registry (`apps/api/tier/bff/src/modules/secrets-providers/secrets-providers.module.ts:29-33`)
and `test` simply forwards (`.../services/secrets-providers.service.ts:57-62`). The status
queries run on mount (`apps/dashboard/src/domains/secrets-providers/hooks.ts:47-58`,
`apps/dashboard/src/app/(app)/settings/secrets/providers/page.tsx:28-29`), so a slow provider
yields "Couldn't read the connection status" while the runtime probe continues.

**Use:** the same per-module long registry pattern as Backups (or `Effect.timeout` around the
whole probe and parallelise `lookup-self`/`health`), so the RPC budget is >= the probe budget.

### S2 — P2 — `provider-http` reinvents `SafeHttp`, without loopback/metadata denial

The custom `node:http(s)` transport (`provider-http.ts:37-46`, `:110-117`) implements timeout,
1 MiB cap, and no redirects, but has no IP policy, no DNS pinning, and no cancellation.
`SafeHttpClient` already supports a custom CA (`packages/effect/infra/src/net/safe-http/types.ts:30-38`),
timeouts, capped responses, redirect policy, and `EgressPolicy.operatorTarget` denies
loopback/metadata while allowing private LAN (`.../safe-http/policy.ts:33-45`). A provider
document is operator-controlled, so `operatorTarget` is the right policy, not "any host".

**Use:** `SafeHttpClient` with `EgressPolicy.operatorTarget`; map its tagged errors to the
provider error sentences.

### S3 — P2 — Vault KV v2 read is implemented twice

`packages/capabilities/src/vault-secret-provider.ts:61-140` already builds
`/v1/<mount>/data/<path>` and reads `data.data.<field>`; the new
`runtime/.../secrets-providers/vault.client.ts:179-246` does the same by hand. The new
AppRole/list/test layer is genuinely new, but the read path is duplicated.

**Use:** reuse `vaultSecretProvider` for token-mode reads, or extract the KV v2 read into a
shared helper both call.

### S4 — P2 — Dashboard bypasses the composed contract with a stale cast

`apps/dashboard/src/domains/secrets-providers/hooks.ts:26-38` casts `orpcClient` and builds a
second `createTanstackQueryUtils` because "the shared barrel is not wired" — but
`packages/contracts/bff/index.ts:30-32,87-89,132-134` already exports `secretsProviders`. The
module comment repeats the same stale wiring note (`.../secrets-providers.module.ts:17-25`).

**Use:** `orpc.secretsProviders` and delete the local view/cast.

### S5 — P2 — The real HTTP boundary has no spec

There is no `provider-http.spec.ts`; `secrets-provider.probe.spec.ts:29-80` and both client
specs inject `ProviderHttpTransport`, so the 15 s timeout, 1 MiB cap, 3xx handling, and CA path
are untested.

**Use:** a local HTTP server spec that asserts slow-response abort, oversized-body refusal,
redirect refusal, custom CA, and connection reset.

## Database import (`runtime/modules/database`, BFF databases, dashboard databases)

### D1 — P1 — A long import runs inside a 15 s RPC and can leave the ledger `running`

`importDump` writes a `running` ledger row, executes the whole Docker import, then writes the
terminal row in the same call (`runtime/.../database/services/database-import.service.ts:130-160`;
`.../repositories/database-import.repository.ts:206-220`). The BFF uses the global 15 s registry
(`apps/api/tier/bff/src/modules/databases/databases.module.ts:20-22`,
`packages/service-client/src/transport/service-fetch.ts:28`), while the dashboard awaits the
mutation (`apps/dashboard/src/app/(app)/databases/[databaseId]/_components/import-dump-sheet.tsx:100-116`).
The transport standard classifies a long-running operation as one stream with durable resume,
not a request-held action (`docs/architecture/transport-standard.md:50`). A real 7 MiB import
can exceed 15 s: the caller sees failure while the runtime may still be loading. If the abort
interrupts the request, `Effect.result` never reaches `ledger.finish`
(`database-import.service.ts:147-160`), so the row stays `running` forever; a retry can append
the dump twice.

**Use:** the existing execution ledger as the job record — set `running`, run the import detached
(or in a lifecycle worker), update the row in `onInterrupt`/a finalizer, and let the screen follow
it. At minimum, give this module its own long registry, as Backups already does for the same
reason (`apps/api/tier/bff/src/modules/backups/backups.module.ts:22-27`).

### D2 — P2 — Base64-over-JSON reinvents the sanctioned multipart path

The runtime accepts base64 text and caps decoded bytes at 7 MiB because the JSON gateway caps
bodies at 10 MiB (`packages/contracts/runtime/modules/database/import.ts:18-27`,
`apps/api/shared/src/server/bootstrap.ts:121-122`). The uploads contract already documents the
opposite choice: multipart is exempt from the JSON cap, "a base64 field would be both larger and
pointless" (`packages/contracts/bff/modules/uploads.ts:14-19`), and the dashboard already has the
one sanctioned raw-fetch upload helper (`apps/dashboard/src/domains/source/upload/archive-store.ts:187-193`).

**Use:** make the dump a multipart body (a runtime upload route) and stream it to the temp volume;
do not buffer base64 in JSON on both hops. This removes the 33 % overhead and the 7 MiB ceiling.

### D3 — P2 — No interruption test for the import

`database-import.service.spec.ts:204-430` covers success, cleanup, failure and redaction, but never
interrupts the effect or simulates the BFF timeout, so the `running`-forever path is untested.

**Use:** add an interruption spec asserting container/volume cleanup and a terminal
`failed`/`interrupted` ledger row.

## Polling inventory (checked, not all defects)

- Escalation worker: 30 s DB reconcile (`shared/.../on-call/escalation.service.ts:35-36`, `:602-608`).
  No event stream for the worker; acceptable.
- On-call dashboard: the 30 s `refetchInterval` existed when this review started and is
  removed in the current working tree; do not report it as debt, but the polling guard's
  per-file budget will read as stale until the entry is deleted.
- Notifications, secrets and database screens: no polling; consistent with their docs.

## What is already good

- Notification HTTP adapters share `postJson`/`postForm` with manual redirect refusal, a 10 s
  timeout, a 16 KiB response cap and a bounded retry (`shared/.../channels/http.ts:88-132`).
- SMTP bounds replies, message size, connect/TLS timeouts and never echoes credentials
  (`shared/.../channels/smtp.ts:18-27`, `:787-940`).
- Import errors are redacted (`runtime/.../database-import.rules.ts:508-520`) and the ledger never
  stores the dump or the password.
- Secrets provider credentials are sealed and read models only expose `has*` booleans
  (`runtime/.../secrets-provider.model.ts:114-177`, `:247-310`).
- Request paths drop query strings and redact JWT/session segments (`runtime/.../requests.parser.ts:105-137`).

## Validation

- This review wrote only `docs/audit-2026-12-08/transport-review-completed.md`. The audited
  feature paths are clean in `git status` (the features were committed by their owners during
  the review); other in-flight paths belong to other agents and were not touched.
- `git status --short docs/audit-2026-12-08` shows only the report.
- No app, test, lint or type-check command was run against the features; the one repository
  script invoked was the read-only polling guard. It currently reports unrelated in-flight
  dashboard work plus the stale on-call budget noted above, not a poll in the audited
  notification/requests/secrets/database screens.
