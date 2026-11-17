# Backend quality audit — production hazards

**Date:** 2026-11-17
**Scope:** `deployer` backend — `apps/api/**`, `apps/setup/**`, `packages/**`, `vendor/packages/**`
**Method:** read-only static review (grep for failure-swallowing, unsafe casts, non-null assertions, unbounded
I/O, duplicated modules), then source verification of every finding. Findings owned by the running feature agents
were reported only.
**Fixes shipped in this pass:** 9 (see [Fixed](#fixed-in-this-pass)). Everything else below is untouched by design.

Severity: **S1** = production incident or silent data loss, **S2** = wrong/hidden failure or boundary weakness,
**S3** = hygiene with a plausible failure mode. Effort: **XS** < 10 lines, **S** ~1 file, **M** multi-file, **L**
design change.

## Summary

| Category | Count | Highest |
|---|---|---|
| Swallowed failures that continue (`catch {}`, `.catch(() => undefined)`) | 85 sites in `apps/api`, 12 in packages | S1 |
| Failure-path test gaps (module with behaviour and no spec) | 9 | S2 |
| Unbounded work (queries, queues, loops) | 4 | S1 |
| Unsafe casts at a trust boundary (`as unknown as` in non-generic code) | 4 | S2 |
| Non-null assertions | 1 | S3 |
| Inconsistent validation/error mapping between twins | 3 | S2 |
| Duplicate/stale modules | 5 | S3 |

The codebase is generally careful: 60+ of the 85 `catch {}` sites are documented intentional decisions (parse guard →
`undefined`, teardown "already gone", fail-closed authorization). The ones below are the ones that lose information an
operator needs, or change an outcome.

## S1 — production incidents

| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
|---|---|---|---|---|---|---|---|
| Q1 | S1 | Docker image auto-scan | `apps/api/tier/runtime/src/modules/docker/domains/images/queue/docker-image-auto-scan-listener.service.ts:327,336,353` | `void this.drainQueue().finally(...)` keeps no rejection handler: a `runAutoScanForImage` failure rejects `Promise.all`, the `.finally` re-throws, and the listener ends with an unhandled rejection. `isProcessingQueue` is reset, but a worker stuck inside one scan leaves `drainQueue` pending forever, so `isProcessingQueue` never clears and every later `processQueue()` returns early. | One throwing or hanging scan silently stops all future scans (queue grows unbounded in `pendingImageQueue`) or crashes the process under a strict unhandled-rejection policy. | `drainQueue().catch((e) => log)`, and a per-image `try/catch` inside the worker so one image cannot end the drain; add a watchdog/finally that always clears `isProcessingQueue`. **FIXED** — `processQueue` keeps a `.catch`, the worker contains a per-image `try/catch`, and a per-scan deadline races a hung `ensureImageSecurityScan` so the claim is released and the next image drains. | S |
| Q2 | S1 | Traefik config sync | `apps/api/shared/src/core/modules/traefik/services/traefik-sync.service.ts:214-219` | `access(fullPath)` is wrapped in `catch { return { success: true, message: 'File did not exist' } }`. Every error — `EACCES`, `EPERM`, `ELOOP`, `EIO` — is reported as "did not exist" and the file is left in place. | A route file the platform believes it deleted stays live in Traefik: removed services keep answering old routers. Permission regressions look like success. | Only `err.code === 'ENOENT'` may be treated as "absent"; everything else fails with `success: false`. **FIXED** — `access()` rethrows every non-`ENOENT` error into the existing failure result. | XS |
| Q3 | S1 | Shared pagination helper | `apps/api/shared/src/core/utils/drizzle-filter.utils.ts:383-406,434` | `limit`, `offset`, `page` and `pageSize` from the caller go straight into `.limit().offset()`. No clamp, no `page >= 1` check: a negative page yields a negative `OFFSET`, which Postgres rejects (`2201X`) — surfacing as 500 instead of 400. `limit` is also unbounded. | Any endpoint whose contract does not re-validate pagination can be asked for the whole table (memory/latency) or forced into a 500. Inconsistent error mapping: a bad input is reported as a server fault. | Clamp in the helper: `limit = min(max(1, limit), MAX)`, `offset = max(0, page-1)*size`, reject non-finite. Defence in depth behind the contract. **FIXED** — `limit`/`offset`/`page`/`pageSize` are validated (`BadRequestError`, HTTP 400) and `limit`/`pageSize` clamp to `PAGINATION_MAX_LIMIT` (100) before SQL. | S |
| Q4 | S1 | Mesh address resolution | `apps/api/shared/src/core/modules/mesh/shared/utils/mesh-server-url.utils.ts:15-27` | A malformed `APP_URL` silently resolves to `http://localhost:3001`. Nothing distinguishes "unset" from "unparseable". | A node registers itself at `localhost` in the mesh directory, so peers get an address that resolves to themselves. Cross-node routing fails with no error at the source. | Fail (or log at `error` and return `undefined`) when a *configured* `APP_URL` does not parse; keep the fallback only for "unset". **FIXED** — a configured but malformed/non-http(s) `APP_URL` throws an error naming the variable; only an unset value falls back to `http://localhost:3001`. | XS |

## S2 — hidden or misreported failures

| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
|---|---|---|---|---|---|---|---|
| Q5 | S2 | Delivery boundary | `packages/effect/orpc/src/handle.ts:79-80` | `onDomainCause` / `onDomainFailure` run inline in the failure path. A throwing audit sink becomes a defect, so the boundary answers `INTERNAL_SERVER_ERROR` — contradicting its own contract ("an audit write must never change the answer"). | A degraded audit/reporting dependency converts every 403/404 into 500 and hides the real reason from the caller. | **FIXED** — observers now run inside `withoutThrowing`. | XS |
| Q6 | S2 | Request boundary | `packages/effect/orpc/src/request-context.ts:89-93` | The caller-supplied `x-correlation-id` is copied verbatim into every log line and span. No length cap, no charset check. | Log injection/forgery: `\n` splits a text-mode line; ANSI escapes reach terminals; a 1 MB header is repeated on every entry. | **FIXED** — echoed only when ≤128 chars of printable, whitespace-free ASCII; otherwise a fresh UUID. | XS |
| Q7 | S2 | Readiness gate | `apps/api/tier/fleet/src/modules/fleet/services/fleet-readiness-gate.service.ts:130-134` | `catch {}` around `checkFn`, comment "treat as unhealthy and continue retry". The thrown reason is discarded. | A misconfigured probe retries forever with no record of why; the operator sees "unhealthy" with no cause anywhere in the logs. | Log the error once per attempt at `warn` (or aggregate the last cause into the gate's result). | XS |
| Q8 | S2 | Orchestrator phase | `apps/api/tier/orchestrator/src/modules/orchestrator/orchestrator.service.ts:196-205` | Phase persistence failure is `catch {}` with "best-effort; the phase still lives in memory". | After a restart the process returns to `inactive` while the tier is partially provisioned — a state no other actor can explain from the logs. | Emit at `error` on persist failure and expose a `degraded` flag in the phase report. | S |
| Q9 | S2 | DB failure accounting | `apps/api/shared/src/core/modules/database/services/database-failure-tracker.service.ts:60-68` | Recovery is scheduled from an empty `catch`; the failure that triggered it is never recorded. | Bad credentials, a missing database and a transient drop are indistinguishable. Recovery loops against the wrong cause. | Capture `cause` into the failure record and include `err.code` in the log line. | S |
| Q10 | S2 | Traefik middleware parse | `apps/api/shared/src/core/modules/traefik/services/traefik-sync.service.ts:143-162` | Malformed middleware JSON is swallowed and replaced by a default `X-Custom-Header` middleware. | An operator's auth/rate-limit middleware silently disappears from the router while the route still deploys — security-relevant. | Return a typed `ConfigParseFailure` so the sync reports the affected router. **FIXED** — malformed middleware JSON throws `ConfigBuildError` naming the middleware, and the sync reports `success: false` instead of deploying a default header middleware. | S |
| Q11 | S2 | SSE/event bridge | `packages/transport/orpc/src/observable/event-iterator.ts:118-145` | Frames are pushed into an in-memory array with no cap and no pause of the source observable. | A fast producer behind a slow SSE consumer grows memory without bound until the process dies. | Apply backpressure (pause the subscription when a high-water mark is crossed) or fail the iterator past `maxQueued`. | M |
| Q12 | S2 | Effect/Nest bridge | `packages/nest/effect/src/effect-runtime.ts:261-271` | While discovery is incomplete, `runtimeFor()` builds a **new** `ManagedRuntime` per call and never disposes it. | Each boot call during route registration leaks a runtime and its layer scopes/finalizers. | Build once into a temporary field and dispose it on the next successful build; or throw until complete instead of returning a throwaway runtime. | S |
| Q13 | S2 | Builder config | `packages/transport/orpc/src/operations/base/types.ts:275-281`, `operations/zod/utils/pagination.ts:72-78` | `withConfig` mutates the schema instance. Two routes reusing one schema object silently take the last config. | Pagination/sorting/filtering bounds silently change per registration order; the second route's limits win. | Return a shallow copy (`Object.assign({}, schema, {...})`) or store config in a `WeakMap`. | M |
| Q14 | S2 | Provider validation | `packages/utils/provider-schema/src/validation/provider-config.validators.ts:5-15` | `repositoryUrl: z.url()` accepts any scheme (`file:`, `ftp:`); `buildContext` and `artifactPath` are unconstrained strings. | `buildContext: "../../.."` sends docker build outside the checkout; `file:` URLs reach the git fetcher. | Constrain `repositoryUrl` to `https:`, `buildContext` to a relative, non-escaping path, `artifactPath` likewise. | S |
| Q15 | S2 | Pagination validation | `packages/transport/orpc/src/operations/zod/utils/pagination.ts:185` | The Zod builder hardcoded `.min(1)` while reading every other bound from the config; the Standard Schema twin honours `minLimit`. | Two builders validating one contract disagree: `minLimit: 5` is enforced by one and ignored by the other. | **FIXED** — `.min(paginationConfig.minLimit ?? 1)`, with a parity spec. | XS |

## S3 — hygiene with a real failure mode

| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
|---|---|---|---|---|---|---|---|
| Q16 | S3 | Non-null assertion | `packages/ui/src/components/setup/swarm-participation-form.tsx:206-208` | `modes[0]!` asserts a non-empty mode list from a plain `Mode[]`. | A future context mapping with an empty list yields `undefined` as `effectiveMode`, so the wrong fields render and `mode` is sent as `undefined`. | **FIXED** — the map is typed as a non-empty tuple, so `modes[0]` is a `Mode` without an assertion. | XS |
| Q17 | S3 | Logger bootstrap | `vendor/packages/logger/src/index.ts:64` | `eval("require")("pino")` throws in ESM Node (`require` is not defined) and the `catch` silently swaps in the console backend. | Production logs silently lose pino's JSON/redaction when the host is ESM Node; nothing says so. | Log one `warn` on fallback, or use `createRequire(import.meta.url)` where available. | XS |
| Q18 | S3 | Health indicator | `apps/api/shared/src/server/health/indicators/memory.indicator.ts:90-96` | `catch { continue }` inside the per-container loop. | One unreadable cgroup is dropped from the roll-up, so memory pressure can be under-reported. | Record a `degraded` entry instead of skipping. | XS |
| Q19 | S3 | Response cap | `packages/effect/infra/src/net/safe-http/body.ts:36-41`, `packages/effect/platform/src/archive/compression/inflate.ts:45-50` | The cap is checked after the chunk is appended; a single server-controlled chunk is buffered before rejection. | A hostile peer can force one chunk-sized allocation (bounded, but not by `maxBytes`). | Reject when `total + value.length > max` before pushing. | XS |
| Q20 | S3 | UI probe loop | `packages/ui/src/components/setup/use-platform-verification.ts:85-90` | `JSON.stringify(probeTargets)` → `JSON.parse(...)` on every poll just to obtain a stable dependency. | Needlessly re-encodes/decodes the target list every 2 s while the wizard is open. | Keep the string as the dependency and read the list from a ref. | XS |
| Q21 | S3 | BFF session | `apps/api/tier/bff/src/clients/service-auth-context.edge.ts:112-118,165-167` | Session resolution failures become `null` (anonymous) with no local signal, relying on the resolver to log. | A broken session store looks like "user is logged out": every protected call answers 401 instead of 5xx. | Log the failure and expose a `sessionUnavailable` flag to the edge so it can answer 503. | S |

## Dead code / duplication / stale comments

| ID | Area | Evidence | Finding |
|---|---|---|---|
| D1 | Two pagination/sorting/filtering/search stacks | `packages/transport/orpc/src/operations/base/utils/*` vs `operations/zod/utils/*` | Parallel by design (Standard Schema vs Zod), but they drift — Q15 was exactly that, found by inspection, not by a test. A conformance spec (same config → same accept/reject) is the cheap guard; the pagination one now exists. |
| D2 | Setup query client | `packages/ui/src/components/setup/query-client.ts:12-21,26-37` | The same `defaultOptions` literal twice in one file; the second copy already exists to serve the same purpose. Extract one const. |
| D3 | Env helpers | `packages/config/env/src/utils.ts:18-31` | Two JSDoc blocks for one `guardedUrl` (the first describes a signature that no longer exists, including a `_fallback` param it no longer takes). |
| D4 | Env helpers | `packages/config/env/src/utils.ts:67` | `ctx.value = val` inside a `superRefine` callback: the transform at `:69` is what trims. The assignment's intent is unclear; verify against the pinned Zod version or delete it. |
| D5 | Legacy ciphertext | `packages/effect/infra/src/crypto/legacy-ciphertext.ts` | Read/decrypt-only path kept for migration. Not dead today, but there is no removal trigger or owner; add a "delete after <date>" marker or a metric that fires when it is still used. |

## Missing failure-path tests

| Module | Behaviour with no spec |
|---|---|
| `packages/effect/orpc/src/request-context.ts` | Correlation id + actor derivation (spec now added alongside this audit). |
| `packages/transport/orpc/src/operations/zod/utils/*` | Pagination/sorting/search/filtering builders had no test at all (pagination parity spec now added). |
| `packages/ui/src/components/setup/swarm-participation-form.tsx` | Draft → payload mapping and context fallback (spec now added). |
| `packages/config/env/src/cli.ts` | Only `shellQuote` is tested; no test for `--env`/`--command` parsing, `.env` merge precedence, or exit codes. |
| `apps/api/shared/src/core/utils/drizzle-filter.utils.ts` | No spec for the negative-page/limit path (Q3). Spec added with the fix. |
| `apps/api/shared/src/core/modules/traefik/services/traefik-sync.service.ts` | No spec for the delete/parse failure paths (Q2, Q10). Spec added with the fix. |
| `packages/effect/infra/src/net/address.ts` | `hostOf`/`toOrigin` edge cases (bare IPv6, malformed scheme) are exercised only indirectly. |
| `apps/api/tier/runtime/.../docker-image-auto-scan-listener.service.ts` | The queue drain has no spec (Q1). Failure-path specs added with the fix. |
| `packages/effect/orpc/src/domain-error-interceptor.ts` | Covered; listed as the model the two gaps above should follow. |

## Fixed in this pass

The first four landed earlier in packages not owned by a running feature agent; the 2026-11-17 batch below
lands in `apps/api` modules whose owners handed them over (see the roadmap status notes).

1. `packages/effect/orpc/src/handle.ts` — observer callbacks (`onDomainCause`, `onDomainFailure`) can no longer turn a
   mapped refusal into a 500. Test: `handle.spec.ts` "keeps the mapped refusal when an observer throws".
2. `packages/effect/orpc/src/request-context.ts` — `x-correlation-id` is echoed only when it is ≤128 chars of
   printable, whitespace-free ASCII. Test: `handle.spec.ts` "drops a caller id that could forge a log line".
3. `packages/transport/orpc/src/operations/zod/utils/pagination.ts` — `minLimit` honoured, matching the Standard
   Schema builder. Test: `operations/__tests__/pagination-config-parity.test.ts` (bounds + builder parity).
4. `packages/ui/src/components/setup/swarm-participation-form.tsx` — `modes[0]!` replaced by a non-empty tuple type.
   Test: `packages/ui/__tests__/components/setup/swarm-participation-form.test.tsx` (context fallback + active mode).
5. `apps/api/tier/runtime/.../docker-image-auto-scan-listener.service.ts` (Q1) — the drain keeps a `.catch` and always
   releases `isProcessingQueue`, a per-image failure is contained in the worker, and a per-scan deadline releases a
   hung scan so later images still drain. Tests: `docker-image-auto-scan-listener.service.spec.ts`
   "keeps scanning later images when one scan and its error report both throw" and
   "gives up on a stuck scan and drains the next image".
6. `apps/api/shared/src/core/modules/traefik/services/traefik-sync.service.ts` (Q2) — `access()` only treats `ENOENT`
   as "absent"; `EACCES`/`EPERM`/`ELOOP`/`EIO` produce `success: false`. Tests: `traefik-sync.service.spec.ts`
   "does not report a deleted file when the existence check fails for a reason other than ENOENT" and
   "keeps reporting success when the file is genuinely absent".
7. Same file (Q10) — malformed middleware JSON throws `ConfigBuildError` naming the middleware; the sync reports
   `success: false` and deploys nothing. Tests: `traefik-sync.service.spec.ts` "fails the sync instead of replacing a
   malformed middleware JSON with a default", "throws a typed build error instead of silently dropping malformed
   middleware JSON", "keeps a well-formed middleware configuration intact".
8. `apps/api/shared/src/core/utils/drizzle-filter.utils.ts` (Q3) — `limit`/`offset`/`page`/`pageSize` validated before
   SQL (negative/non-finite → typed 400) and `limit`/`pageSize` clamp to `PAGINATION_MAX_LIMIT` (100). Tests:
   `drizzle-filter.utils.spec.ts` "rejects a negative offset with a typed 400 instead of a Postgres 2201X",
   "clamps an oversized limit to the configured maximum", the invalid-limit/page/pageSize `it.each` cases, and
   "clamps an oversized pageSize and keeps the derived offset consistent".
9. `apps/api/shared/src/core/modules/mesh/shared/utils/mesh-server-url.utils.ts` (Q4) — a configured but malformed
   `APP_URL` (or a non-http(s) one) throws an error naming the variable; only an unset value falls back to
   `http://localhost:3001`. Tests: `mesh-server-url.utils.spec.ts` "fails loudly, naming APP_URL, for malformed value
   %s", "falls back to localhost only when APP_URL is unset", "names APP_URL when the malformed value comes from
   process.env".

### Validation

One Turbo invocation for the three touched packages:

```
bun x turbo run type-check test --filter=@deployer/svc-runtime --filter=@deployer/shared --filter=@deployer/orpc-utils
```

That invocation cannot go green on this shared working tree because parallel agents' in-flight edits break two
upstreams: `@deployer/project-contracts#build:types` (`Cannot find module '../manifest/schemas'`) and
`@deployer/runtime-contracts#build` (stale `dist.previous-*` inputs), and `@deployer/svc-runtime#test` was interrupted
(exit 130). The suites were therefore confirmed directly at the same commit:

```
apps/api/shared:  bun --bun x vitest run <the 3 specs>  → 3 files, 36 tests passed
apps/api/tier/runtime: bun --bun x vitest run <the 1 spec> → 1 file, 7 tests passed (2 new)
```

Type-check is clean for every touched file: `apps/api/shared` reports 37 errors in 16 files
(`src/config/auth/*`, `src/core/authz/*`, `project-access.service.ts` — parallel authz work) and `svc-runtime`
reports 42 errors in 18 files (deployment preview, docker facade, database repositories); none is in
`drizzle-filter.utils.ts`, `mesh-server-url.utils.ts`, `traefik-sync.service.ts` or the auto-scan listener.

Once the parallel contract/authz changes land, the Turbo invocation above is the gate.

## Deliberately not touched

| Hazard | Why |
|---|---|
| Q7/Q8 (orchestrator), Q9 (DB tracker), Q14 (provider config) | `apps/api/**` feature/shared-domain code. `authz`, `deployment`, `project`, `mesh` and `web` are being edited by the running feature agents; the rest sit on the same interfaces. |
| Q5–Q6 sibling copies in `packages/nest/effect/src/access/*` | Mesh/authz ownership. |
| Q11 (event-iterator backpressure), Q12 (runtime leak), Q13 (schema mutation) | Correct fixes change behaviour of the transport/runtime core; they need a design decision, not a drive-by patch. |
| Q15 in `base/utils/pagination.ts` | Already correct; only the Zod twin was wrong. |
