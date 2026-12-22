# H04 — Remote runtime gateway & app edge/network: integration handoff

Bundle **H04** of the H-wave (`docs/feature-wave/H00-roadmap.md`): remote HTTPS/SSE runtime gateway +
gateway auth/token exchange; app own URLs/hostnames/TLS/route read model; public webhook route + outbound
event webhook delivery; CDN purge self-service; dynamic sidecars + public child port allocation/exposure.

Worktree `/Users/mathis/.local/share/opencode/worktree/hwave`, branch `hwave`, base `363c03050`.
No manager or worker commits or pushes. H01/H02/H03/H06–H10 work in the tree is preserved; H03 files/docs are
not touched.

## Status

**Done** in tree for all five features (persisted state, typed refusals, idempotency, quota/rate limits, audit,
tenant isolation, protocol/SDK/vectors/docs, targeted tests). No manager/worker committed or pushed. Primary
applies the shared barrel/ownership/env/infra snippets and out-of-ownership literal test updates below, regenerates
BFF OpenAPI/SDK artifacts, and integrates/commits.

## Slots, tables and migrations

H04 owns slots **0333–0337** (`20261216013400`–`20261216013800`).

| Slot | Migration                                               | Change                                                                                                                                                                                                                                                                                                                                                                      |
| ---- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0333 | unused / reserved                                       | Feature 1 gateway sessions/nonces/revocations live in the node-local governance SQLite store (`apps/api/tier/node-agent/src/local/runtime-audit-store/runtime-gateway-store.ts`, migrated append-only). No global schema needed; record unused.                                                                                                                             |
| 0334 | `20261216013500_0334_runtime_app_edge_hostnames`        | New `runtime_app_hostnames`: per-workload hostname request/verification ledger (host/path/scheme, verification token/status, DNS checked/verified times, route application refusal fields). Drizzle `runtime-app-h04-edge.ts`.                                                                                                                                              |
| 0335 | `20261216013600_0335_runtime_app_webhooks`              | New `runtime_app_webhook_endpoints` (inbound public endpoint token hash + sealed signing secret + filters/limits), `runtime_app_webhook_inbound_deliveries`, `runtime_app_webhook_subscriptions` (outbound URL + sealed secret + filters/retry), `runtime_app_webhook_deliveries` (outbound ledger with lease/retry/dedupe/refusal). Drizzle `runtime-app-h04-webhooks.ts`. |
| 0336 | `20261216013700_0336_runtime_app_cdn_purges`            | New `runtime_app_cdn_purge_requests` (self-service purge request/operation ledger with host results, statuses, idempotency key/fingerprint, refusal fields). Drizzle `runtime-app-h04-cdn.ts`.                                                                                                                                                                              |
| 0337 | `20261216013800_0337_runtime_app_sidecars_public_ports` | New `runtime_app_sidecars` (persisted sidecar spec, engine container/status/limits) and `runtime_app_port_publications` (public port lease exposure ledger referencing `runtime_port_leases`). Drizzle `runtime-app-h04-sidecars.ts`.                                                                                                                                       |

Migration spec: `packages/schema/src/global/runtime/runtime-app-h04-migrations.spec.ts` (idempotent SQL, Drizzle
parity, no plaintext secret columns). Barrel/ownership/shared-reader snippets are in the primary snippets section.

## Features and API surface

### Feature 1 — Remote HTTPS/SSE runtime gateway + gateway auth/token exchange

- New contracts module `packages/contracts/runtime-app/modules/gateway` (`index.ts`, `registry.ts`):
    - Feature `gateway`; scopes `gateway.exchange`, `gateway.read`, `gateway.revoke`.
    - Procedures (all `servedBy: 'agent'`):
        - `gateway.tokenExchange` POST `/v1/gateway/token` (mutation) — body `{ audience?, scopes?, ttlSeconds?, nonce? }`;
          accepts workload bearer token (local verifier) or app-instance token (verified via runtime domain route
          `/app/v1/runtime/gateway/app-instance/verify` with node-signed assertion). Returns session token once
          (`tokenType: 'Bearer'`, `token: 'dgs_…'`), session id/jti, principal kind/metadata, node, audience, scopes,
          issued/expiry times.
        - `gateway.session` GET `/v1/gateway/session` — current session view (no token).
        - `gateway.revoke` POST `/v1/gateway/revoke` (mutation) — body `{ sessionId?, jti?, all? }` revokes own
          session(s); returns count/revokedAt.
    - Domain helper contract `runtimeGatewayDomainVerifyContract` POST `/app/v1/runtime/gateway/app-instance/verify`
      (node assertion header `x-deployer-gateway-node-assertion`; input `{ token }`; output typed ok/reason).
    - Pure node-assertion helpers `signGatewayNodeAssertion` / `verifyGatewayNodeAssertion` (HMAC platform secret,
      short TTL, audience `runtime`, nodeId/requestId/jti).
- Node-agent:
    - `src/local/runtime-audit-store/runtime-gateway-store.ts` — append-only SQLite migration step:
      `runtime_gateway_sessions` (session id/jti, token hash, principal kind/id/label, workload/service/deployment/
      org/node/audience, scopes jsonb, issued/expires/revoked timestamps, nonce hash), `runtime_gateway_nonces`
      (principal key + nonce unique, expires), `runtime_gateway_rate_windows`; methods create/findByTokenHash/
      findById/revoke/list/sessionCount/recordNonce/acquireExchangeRate/prune.
    - `src/modules/runtime/gateway/runtime-gateway.rules.ts` — env config (enable flag, listen host/port, TLS cert/key
      file paths, loopback insecure dev flag, audience, TTL bounds, body limit, timeouts, proxy trust), TLS refusal
      `gateway_tls_unavailable` naming `RUNTIME_GATEWAY_TLS_CERT_FILE`/`RUNTIME_GATEWAY_TLS_KEY_FILE` + manual path,
      session token mint/hash/parse, nonce/audience rules, SSE framing/heartbeat/silence-timeout helpers, proxy header
      trust rules.
    - `src/modules/runtime/gateway/runtime-gateway.service.ts` — Effect service: exchange (workload/app-instance),
      verify session token, session view, revoke, rate limit 429 `rate_limit_exceeded`, audit via existing runtime
      audit store, typed errors (401 unauth/expired/revoked/audience, 403 scope denied, 409 `gateway_nonce_replayed`,
      412 `gateway_audience_mismatch`, 503 `gateway_store_unavailable`).
    - `src/modules/runtime/gateway/runtime-gateway.server.ts` — `node:https` listener (loopback plain `node:http`
      only when `RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV=true` AND host is loopback) with `/health`, token
      exchange endpoint (`POST /api/v1/gateway/token` handled directly), authenticated proxy for all `/api/v1/...`
      procedures to the local runtime Unix socket using the gateway session token, SSE streaming pass-through with
      backpressure/cancel/cleanup, upstream/response timeouts, SSE silence timeout, proxy header trust, typed TLS
      refusal at bind (recorded `refused` state, never silently plaintext).
    - `src/modules/runtime/gateway/runtime-gateway.auth-provider.ts` — wraps `WorkloadTokenVerifier`: `dgs_` session
      tokens verify through `RuntimeGatewayService` into a `WorkloadPrincipal` (with session audience/scopes), other
      tokens delegate to the workload verifier; used as `UnixAuthProvider` in `runtime-transport.module.ts` so local
      socket + gateway proxy enforce identical gate/quota/idempotency/SSE logic.
    - Node-agent controller procedures (`runtime-h04.controller.ts`): exchange/session/revoke call gateway service
      locally; all other H04 procedures delegate to runtime domain app routes.
- Runtime tier:
    - `RuntimeAppGatewayController` implements `runtimeGatewayDomainVerifyContract` with node-assertion verification
      (PlatformSecret accepted ring) and `AppInstanceService.verifyToken` (PlatformIngressModule); typed 401/403/503.
      Module wiring snippet for `PlatformIngressModule`/provider if needed.
- Registry/protocol: add `gateway` feature + 3 scopes + 3 procedures; vectors success/auth/error; SDK `gateway`
  namespace; OpenAPI/JSON schema/API.md/docs regenerated. SSE tunneling is covered by gateway server tests using
  existing stream procedures (logs.stream/config.watch etc.).

### Feature 2 — App own URLs/hostnames/TLS/route read model

- New contracts module `packages/contracts/runtime-app/modules/network` (`index.ts`, `registry.ts`):
    - Feature `network`; scopes `network.read`, `network.manage`.
    - Procedures (`servedBy: 'runtime'`):
        - `network.urls.list` GET `/v1/network/urls` (read) — rich read model derived from persisted
          `ingress_routes` (fleet), `ingress_lane_publications`, `project_domains` + `service_domain_mappings` +
          `domain_certificates` (project), `tls_certificate_versions`/`tls_certificate_assignments` (fleet),
          `deployment_runtime_bindings`, `cdn_configurations`, and `runtime_app_hostnames` (own requests). Each URL has
          scheme/host/path/url, targetPort, visibility, source, status (`active|pending|disabled|unknown`),
          verification (`verified|pending|unverified|unknown` + method/times/reason), ownership ids, TLS metadata
          (enabled, status valid/expiring/expired/missing/pending/unknown, provider/issuer/SANs/notBefore/notAfter/
          lastCheckedAt/source/reason). `sources` reports per-source availability (`available|empty|unavailable` +
          dependency/manualPath); missing data is unknown/empty honestly, never fabricated verified/TLS-issued. If the
          platform DB read fails -> 503 `runtime_store_unavailable` naming `platform-database`.
        - `network.hostnames.add` POST `/v1/network/hostnames` (mutation) — body `{ host, pathPrefix?, scheme? }`;
          validates lowercase host/path/scheme; rejects reserved/invalid; if existing project/site mapping already maps
          host to this service returns that URL reference; otherwise persists `runtime_app_hostnames` row pending with
          DNS TXT instructions (`_deployer-verify.<host>` = token), honest `routing: { status: 'unrouted',
dependency: 'project-domain-manager', manualPath }`; does not claim live/verified.
        - `network.hostnames.verify` POST `/v1/network/hostnames/{requestId}/verify` (mutation) — performs real DNS TXT
          lookup via injectable resolver (`node:dns/promises` live) against stored record; only matching TXT marks
          verified; on success tries injectable `RuntimeAppHostnameRoutePort`; missing route provider records typed
          refusal (`hostname_routing_unavailable`, dependency `project-domain-manager`/`fleet-ingress`, manual path) with
          status `verified_unrouted` (never claims routed); DNS lookup failure/mismatch honest failed/pending.
        - `network.hostnames.remove` DELETE `/v1/network/hostnames/{requestId}` (mutation) — own request only; marks
          removed (if route was applied tries revoke port; missing provider typed refusal persisted); cross-tenant 404.
- Runtime tier: `RuntimeAppNetworkController`, `RuntimeAppNetworkRepository` (reads shared tables read-only +
  owns `runtime_app_hostnames`), `RuntimeAppNetworkService`, rules (pure URL/TLS derivation, host validation,
  expiry status from notAfter/now), optional route port + DNS resolver provider. Module wiring in
  `runtime-app.module.ts`. Shared-reader snippets for runtime on `project_domains`, `service_domain_mappings`,
  `domain_certificates`, `tls_certificate_versions`, `tls_certificate_assignments`, `ingress_routes` (and existing
  `ingress_lane_publications`, `cdn_configurations`).

### Feature 3 — Public webhook route + outbound event webhook delivery

- New contracts module `packages/contracts/runtime-app/modules/webhooks` (`index.ts`, `registry.ts`):
    - Feature `webhooks`; scopes `webhooks.read`, `webhooks.manage`.
    - Inbound procedures (`servedBy: 'runtime'`):
        - `webhooks.inbound.list` GET `/v1/webhooks/inbound` (read).
        - `webhooks.inbound.create` POST `/v1/webhooks/inbound` (mutation) — body `{ name, enabled?, eventFilters?,
maxBodyBytes?, rateLimitPerMinute?, forwardTimeoutMs? }`; returns view + `publicToken` once +
          `signingSecret` once + relative public path (`/app-webhooks/inbound/<token>`; base URL only when configured).
        - `webhooks.inbound.rotateSecret` POST `/v1/webhooks/inbound/{endpointId}/rotate-secret` (mutation) — body
          `{ rotateToken?: boolean }`; returns new signing secret once (+ new token once when rotated).
        - `webhooks.inbound.delete` DELETE `/v1/webhooks/inbound/{endpointId}` (mutation).
        - `webhooks.inbound.deliveries` GET `/v1/webhooks/inbound/deliveries` (read; filters endpointId/status/limit/
          cursor).
    - Outbound procedures (`servedBy: 'runtime'`):
        - `webhooks.outbound.list` GET `/v1/webhooks/outbound` (read).
        - `webhooks.outbound.create` POST `/v1/webhooks/outbound` (mutation) — body `{ name, url, eventFilters?,
enabled?, timeoutMs?, maxAttempts?, backoffBaseMs?, backoffMaxMs? }`; SSRF-safe URL validation; returns view
            - `signingSecret` once.
        - `webhooks.outbound.delete` DELETE `/v1/webhooks/outbound/{subscriptionId}` (mutation).
        - `webhooks.outbound.deliveries` GET `/v1/webhooks/outbound/deliveries` (read; filters subscriptionId/status/
          limit/cursor).
    - Public receiver (not a runtime-app procedure): raw Nest controller `POST /app-webhooks/inbound/:token` in
      runtime tier; verifies token hash lookup (unknown/disabled -> generic 404 no oracle), HMAC signature header
      `x-deployer-signature: t=<unix>,v1=<hex>` + timestamp tolerance, optional `Idempotency-Key`/`x-deployer-delivery-id`
      dedupe, size bound 413, event header `x-deployer-event` filter, persisted rate limit 429, forwards to app
      workload via injectable `RuntimeAppWebhookForwardPort` (live Docker container resolve + HTTP fetch to container
      IP/port with timeout; missing Docker/container/port -> typed refusal `webhook_forward_unavailable` dependency
      `app-workload-forward` + manual path; never fake success), persists delivery ledger status, audit. Raw body
      capture snippet if middleware needs it.
- Outbound delivery worker/service (`RuntimeAppWebhookOutboundWorker` ServiceLifecycle, sleep-first bounded loop,
  env `RUNTIME_APP_WEBHOOK_DELIVERY_*`): enqueue deliveries for matching `runtime_app_events` rows into ledger
  (unique `(subscription_id, event_id)` dedupe, event type wildcard filters), claim due rows with lease
  (`FOR UPDATE SKIP LOCKED` style in repository) + lease expiry recovery, real HTTP fetch with signature headers
  (`x-deployer-event-id`, `x-deployer-event-type`, `x-deployer-signature: t=...,v1=...` HMAC-SHA256 using
  timestamp+body), SSRF guard (shared notification SSRF target guard / injectable resolver), exponential backoff
  retry up to maxAttempts then dead_letter, redacted errors (no response body/secret), typed refusals when
  transport/sink unavailable (`webhook_delivery_unavailable` dependency `outbound-network` + manual path),
  audit, no fake delivery.
- Runtime tier: `runtime-app.webhooks.controller.ts` (inbound/outbound procedures), `runtime-app.webhooks.service.ts`,
  `runtime-app.webhooks.repository.ts`, `runtime-app.webhooks.rules.ts`, `runtime-app.webhooks.forward.ts` (port),
  `runtime-app.webhooks.public.controller.ts` (raw public receiver), `runtime-app.webhooks.worker.ts`, providers.

### Feature 4 — CDN purge self-service

- New contracts module `packages/contracts/runtime-app/modules/cdn` (`index.ts`, `registry.ts`):
    - Feature `cdn`; scopes `cdn.read`, `cdn.write`.
    - Procedures (`servedBy: 'runtime'`):
        - `cdn.purges.create` POST `/v1/cdn/purges` (mutation) — body `{ kind: 'all'|'urls'|'tags'|'prefix',
urls?, tags?, prefixes?, dryRun? }`; validates targets (urls absolute/own hosts or paths, tags bounded, prefixes
          start '/', all has no targets), resolves app own hosts from URL read model + matching `cdn_configurations`
          (org/project), persists request/operation ledger row unless dryRun; dryRun returns planned hosts/provider
          config/refusal preview without side effects; real provider calls via existing `CdnPurgeProviderPort` (reuse
          `apps/api/tier/runtime/src/modules/cdn` rules/provider/config) per host/config; status
          pending/succeeded/partial/failed/refused; unmanaged host `cdn_host_unmanaged` (dependency `cdn-configuration`,
          manual path), provider not configured `cdn_provider_unavailable` (dependency `CDN_PURGE_ENDPOINT`/
          `CDN_PURGE_TOKEN`, manual path), never claims purged unless provider says purged; quota/rate limit 429,
          idempotency key/fingerprint (same key+same body replay; different body 409 `idempotency_conflict`), audit.
        - `cdn.purges.list` GET `/v1/cdn/purges` (read; status/limit/cursor own scope).
        - `cdn.purges.get` GET `/v1/cdn/purges/{purgeId}` (read; cross-tenant 404).
- Runtime tier: `runtime-app.cdn.controller.ts`, service, repository, rules (pure validation/fingerprint/status
  aggregation), providers; reuse existing `CdnPurgeProviderPort` + `cdn_configurations` table read; module wiring.

### Feature 5 — Dynamic sidecars + public child port allocation/exposure

- New contracts module `packages/contracts/runtime-app/modules/sidecars` (`index.ts`, `registry.ts`):
    - Feature `sidecars`; scopes `sidecars.read`, `sidecars.manage`; port exposure procedures use feature
      `network` + `network.read`/`network.manage`.
    - Sidecar procedures (`servedBy: 'runtime'`):
        - `sidecars.list` GET `/v1/sidecars` (read).
        - `sidecars.create` POST `/v1/sidecars` (mutation) — body strict `{ name?, parentProcessId?, image (digest
pinned), command, env?, envRefs?, ports?, volumes?, resources?, hardening?, readiness?, restartPolicy?,
ttlSeconds? }`; constraints: cannot weaken workload hardening policy (uses persisted hardening policy +
          `runtime-app.process-hardening` gates; rejects privileged/root/capabilitiesAdd/readonlyRootfs false/
          noNewPrivileges false/seccomp other/host network/host mounts/ports binding), bounded resources ≤ policy,
          name uniqueness, parent process owned (foreign 404), sidecar quota, envRefs resolved via injectable port
          (typed `secret_binding_unavailable` dependency `platform-secrets` + manual path), builds hardened spec via
          `buildHardenedProcessSpec` on workload network with server-derived ownership labels, engine create+start via
          `ProcessEnginePort`, persisted row/status, audit/idempotency/engine unavailable 503.
        - `sidecars.get` GET `/v1/sidecars/{sidecarId}` (read; own only, foreign 404; includes engine inspect honesty).
        - `sidecars.start` POST `/v1/sidecars/{sidecarId}/start` (mutation).
        - `sidecars.stop` POST `/v1/sidecars/{sidecarId}/stop` (mutation; signal/stop via engine, persist status).
        - `sidecars.logs` GET `/v1/sidecars/{sidecarId}/logs` (read; bounded log snapshot lines redacted via engine
          `logsProcess`; query tail/limit/after cursor).
        - `sidecars.remove` DELETE `/v1/sidecars/{sidecarId}` (mutation; stop+remove snapshot, persist status removed).
    - Public child port procedures (`servedBy: 'runtime'`, feature `network`, scope `network.read`/`network.manage`):
        - `network.ports.list` GET `/v1/network/ports` (read) — own `runtime_port_leases` joined publications.
        - `network.ports.allocate` POST `/v1/network/ports` (mutation) — body `{ targetPort, protocol?, processId?,
sidecarId?, publicHost?, ttlSeconds? }`; allocates port from configured public port pool
          (`RUNTIME_APP_PUBLIC_PORT_POOL_START`/`END`, else typed refusal `public_port_pool_unavailable` dependency
          `public-port-pool` + manual path), uses existing `RuntimeAppPortLeasesService` conflict-checked lease
          (`runtime_port_leases`), persists `runtime_app_port_publications` (allocated), conflict/exhaustion typed
          (409 `port_lease_conflict`/`port_pool_exhausted`, 429 quota), idempotency/fingerprint, audit.
        - `network.ports.expose` POST `/v1/network/ports/{publicationId}/expose` (mutation) — route/ingress mapping via
          injectable `RuntimeAppPortExposurePort`; live provider unavailable -> typed refusal
          `ingress_provider_unavailable` dependency `ingress-provider`/`fleet-ingress` + manual path persisted; no fake
          exposure; success persists route id/name + status exposed; own scope only.
        - `network.ports.release` POST `/v1/network/ports/{publicationId}/release` (mutation) — revoke route via port
          when exposed (missing provider typed refusal + leave exposed), then release port lease via existing service
          / repository; persist released/expired; own scope only.
    - Expiry GC: `RuntimeAppH04GcService`/worker (or sidecar expirer) expires sidecars (engine stop/remove, status
      stopped, error `ttl_expired`) and port publications/leases past `expiresAt` (release lease, status expired),
      idempotent, bounded; integration snippet for H02 GC hook noted; no H02 GC file edits.
- Runtime tier: `runtime-app.sidecars.controller.ts` + service/repository/rules/providers + port exposure port;
  `runtime-app.ports.controller.ts` + service/repository/rules/providers; sidecar env resolver port; GC worker.

## Procedure / domain-route map (30 new procedures)

Wire paths are under `/api/v1/...` for the runtime protocol; domain routes are under `/app/v1/runtime/...` and
implemented by runtime-app controllers via `runtimeDomainAppContract` keys in parentheses.

| Procedure                     | Method + wire path                                     | Feature  | Scope            | Mutation | servedBy | Domain route (contract key)                                                                   |
| ----------------------------- | ------------------------------------------------------ | -------- | ---------------- | -------- | -------- | --------------------------------------------------------------------------------------------- |
| gateway.tokenExchange         | POST `/v1/gateway/token`                               | gateway  | gateway.exchange | yes      | agent    | — (local gateway service)                                                                     |
| gateway.session               | GET `/v1/gateway/session`                              | gateway  | gateway.read     | no       | agent    | —                                                                                             |
| gateway.revoke                | POST `/v1/gateway/revoke`                              | gateway  | gateway.revoke   | yes      | agent    | —                                                                                             |
| network.urls.list             | GET `/v1/network/urls`                                 | network  | network.read     | no       | runtime  | `/app/v1/runtime/network/urls` (`networkUrlsList`)                                            |
| network.hostnames.add         | POST `/v1/network/hostnames`                           | network  | network.manage   | yes      | runtime  | `/app/v1/runtime/network/hostnames` (`networkHostnameAdd`)                                    |
| network.hostnames.verify      | POST `/v1/network/hostnames/{requestId}/verify`        | network  | network.manage   | yes      | runtime  | `/app/v1/runtime/network/hostnames/{requestId}/verify` (`networkHostnameVerify`)              |
| network.hostnames.remove      | DELETE `/v1/network/hostnames/{requestId}`             | network  | network.manage   | yes      | runtime  | `/app/v1/runtime/network/hostnames/{requestId}` (`networkHostnameRemove`)                     |
| network.ports.list            | GET `/v1/network/ports`                                | network  | network.read     | no       | runtime  | `/app/v1/runtime/network/ports` (`networkPortsList`)                                          |
| network.ports.allocate        | POST `/v1/network/ports`                               | network  | network.manage   | yes      | runtime  | `/app/v1/runtime/network/ports` (`networkPortAllocate`)                                       |
| network.ports.expose          | POST `/v1/network/ports/{publicationId}/expose`        | network  | network.manage   | yes      | runtime  | `/app/v1/runtime/network/ports/{publicationId}/expose` (`networkPortExpose`)                  |
| network.ports.release         | POST `/v1/network/ports/{publicationId}/release`       | network  | network.manage   | yes      | runtime  | `/app/v1/runtime/network/ports/{publicationId}/release` (`networkPortRelease`)                |
| webhooks.inbound.list         | GET `/v1/webhooks/inbound`                             | webhooks | webhooks.read    | no       | runtime  | `/app/v1/runtime/webhooks/inbound` (`webhooksInboundList`)                                    |
| webhooks.inbound.create       | POST `/v1/webhooks/inbound`                            | webhooks | webhooks.manage  | yes      | runtime  | `/app/v1/runtime/webhooks/inbound` (`webhooksInboundCreate`)                                  |
| webhooks.inbound.rotateSecret | POST `/v1/webhooks/inbound/{endpointId}/rotate-secret` | webhooks | webhooks.manage  | yes      | runtime  | `/app/v1/runtime/webhooks/inbound/{endpointId}/rotate-secret` (`webhooksInboundRotateSecret`) |
| webhooks.inbound.delete       | DELETE `/v1/webhooks/inbound/{endpointId}`             | webhooks | webhooks.manage  | yes      | runtime  | `/app/v1/runtime/webhooks/inbound/{endpointId}` (`webhooksInboundDelete`)                     |
| webhooks.inbound.deliveries   | GET `/v1/webhooks/inbound/deliveries`                  | webhooks | webhooks.read    | no       | runtime  | `/app/v1/runtime/webhooks/inbound/deliveries` (`webhooksInboundDeliveries`)                   |
| webhooks.outbound.list        | GET `/v1/webhooks/outbound`                            | webhooks | webhooks.read    | no       | runtime  | `/app/v1/runtime/webhooks/outbound` (`webhooksOutboundList`)                                  |
| webhooks.outbound.create      | POST `/v1/webhooks/outbound`                           | webhooks | webhooks.manage  | yes      | runtime  | `/app/v1/runtime/webhooks/outbound` (`webhooksOutboundCreate`)                                |
| webhooks.outbound.delete      | DELETE `/v1/webhooks/outbound/{subscriptionId}`        | webhooks | webhooks.manage  | yes      | runtime  | `/app/v1/runtime/webhooks/outbound/{subscriptionId}` (`webhooksOutboundDelete`)               |
| webhooks.outbound.deliveries  | GET `/v1/webhooks/outbound/deliveries`                 | webhooks | webhooks.read    | no       | runtime  | `/app/v1/runtime/webhooks/outbound/deliveries` (`webhooksOutboundDeliveries`)                 |
| cdn.purges.create             | POST `/v1/cdn/purges`                                  | cdn      | cdn.write        | yes      | runtime  | `/app/v1/runtime/cdn/purges` (`cdnPurgeCreate`)                                               |
| cdn.purges.list               | GET `/v1/cdn/purges`                                   | cdn      | cdn.read         | no       | runtime  | `/app/v1/runtime/cdn/purges` (`cdnPurgeList`)                                                 |
| cdn.purges.get                | GET `/v1/cdn/purges/{purgeId}`                         | cdn      | cdn.read         | no       | runtime  | `/app/v1/runtime/cdn/purges/{purgeId}` (`cdnPurgeGet`)                                        |
| sidecars.list                 | GET `/v1/sidecars`                                     | sidecars | sidecars.read    | no       | runtime  | `/app/v1/runtime/sidecars` (`sidecarsList`)                                                   |
| sidecars.create               | POST `/v1/sidecars`                                    | sidecars | sidecars.manage  | yes      | runtime  | `/app/v1/runtime/sidecars` (`sidecarsCreate`)                                                 |
| sidecars.get                  | GET `/v1/sidecars/{sidecarId}`                         | sidecars | sidecars.read    | no       | runtime  | `/app/v1/runtime/sidecars/{sidecarId}` (`sidecarsGet`)                                        |
| sidecars.start                | POST `/v1/sidecars/{sidecarId}/start`                  | sidecars | sidecars.manage  | yes      | runtime  | `/app/v1/runtime/sidecars/{sidecarId}/start` (`sidecarsStart`)                                |
| sidecars.stop                 | POST `/v1/sidecars/{sidecarId}/stop`                   | sidecars | sidecars.manage  | yes      | runtime  | `/app/v1/runtime/sidecars/{sidecarId}/stop` (`sidecarsStop`)                                  |
| sidecars.logs                 | GET `/v1/sidecars/{sidecarId}/logs`                    | sidecars | sidecars.read    | no       | runtime  | `/app/v1/runtime/sidecars/{sidecarId}/logs` (`sidecarsLogs`)                                  |
| sidecars.remove               | DELETE `/v1/sidecars/{sidecarId}`                      | sidecars | sidecars.manage  | yes      | runtime  | `/app/v1/runtime/sidecars/{sidecarId}` (`sidecarsRemove`)                                     |

Non-procedure domain helper: `runtimeGatewayDomainVerifyContract` POST `/app/v1/runtime/gateway/app-instance/verify`
(node-signed assertion, not in runtime protocol registry/OpenAPI). Public raw receiver:
`POST /app-webhooks/inbound/:token`.

## Implementation summary (as built)

- **Feature 1 gateway:** node-agent `src/local/runtime-audit-store/runtime-gateway-store.ts` (node-local SQLite
  sessions/nonces/rate windows, token hashes only), `src/modules/runtime/gateway/{runtime-gateway.{rules,errors,
service,server,auth-provider,app-instance-verifier}.ts}` (TLS listener + typed `gateway_tls_unavailable`,
  loopback-only explicit dev plaintext, token exchange/session/revoke, app-instance node-assertion verifier, audit,
  exchange rate limit, HTTPS reverse proxy to local runtime UDS with SSE byte pass-through/backpressure/cancel/silence
  timeout/proxy header trust), controller/routes wired in `runtime-h04.controller.ts` and
  `runtime-transport.module.ts` (`UnixAuthProvider` -> `RuntimeGatewayAuthProvider`); runtime tier
  `runtime-app.gateway.{controller,providers}.ts` (`/app/v1/runtime/gateway/app-instance/verify` node-asserted
  `AppInstanceService` verification). Session/revocation/nonce replay, audience mismatch, expiry, TLS refusal, SSE
  framing/cancel/backpressure/silence, auth-failure audit tested in gateway specs (49 tests) + gateway controller spec
  (6) + node-agent controller/domain-gateway specs (12).
- **Feature 2 URLs/hostnames:** `runtime-app.network.{rules,repository,service,hostname-port,controller,providers}.ts`
  derives `network.urls.list` from shared read-only ingress routes/publications, project domains/mappings/cert inventory
  and TLS assignment/version rows, runtime bindings and own hostname requests; honest per-source availability/TLS
  status (never invented verified/TLS); `network.hostnames.{add,verify,remove}` use `runtime_app_hostnames` ledger,
  real DNS TXT lookup, and typed `hostname_routing_unavailable` when route provider is absent. Tests: 3 files / 29 tests.
- **Feature 3 webhooks:** `runtime-app.webhooks.{rules,repository,service,forward,worker,controller,public.controller,
providers}.ts`: sealed secrets/token hashes, one-time secret/token return, rotate/delete, inbound delivery ledger
  with signature/timestamp/idempotency/size/rate/event-filter/no-oracle 404/forward ledger, public raw
  `POST /app-webhooks/inbound/:token`, Docker-backed forward port with typed refusals; outbound subscriptions from
  `runtime_app_events` with filtered cursor, lease/retry/backoff/dead-letter/dedupe ledger, HMAC signature headers,
  SSRF guard, redacted errors, typed transport refusals; sleep-first outbound worker lifecycle. Tests: 4 files / 44 tests.
- **Feature 4 CDN purge:** `runtime-app.cdn.{rules,repository,service,controller,providers}.ts` validates
  all/urls/tags/prefix requests, resolves app own hosts + matching `cdn_configurations`, dry-run plan, persisted
  request ledger with idempotency key/fingerprint, hourly rate limit, host results, statuses, typed
  `cdn_host_unmanaged`/`cdn_provider_unavailable` refusals, reuses `CdnPurgeProviderPort` live adapter, audit;
  list/get own scope. Tests: 3 files / 41 tests.
- **Feature 5 sidecars/public ports:** `runtime-app.sidecars.{rules,repository,service,env,controller,providers}.ts`,
  `runtime-app.ports.{rules,repository,service,exposure,controller}.ts`, `runtime-app.h04gc.{service,worker}.ts`.
  Sidecars persist specs/labels/limits, enforce workload hardening policy and resource caps, reject weakening, use
  `buildHardenedProcessSpec`/engine lifecycle, redacted logs, quota/rate, env-ref resolver typed refusal, audit.
  Ports allocate from configured pool through existing `RuntimeAppPortLeasesService`, persist publications with
  idempotency/fingerprint, quota/rate, expose/revoke through injectable exposure port with typed
  `ingress_provider_unavailable`, release/expiry GC worker + `tick(now)` hook. Tests: 5 files / 29 tests.

## Primary snippets (NOT edited by H04 workers)

### Schema barrels / service barrels / ownership

`packages/schema/src/global/runtime/index.ts` append:

```ts
export * from './runtime-app-h04-edge'
export * from './runtime-app-h04-webhooks'
export * from './runtime-app-h04-cdn'
export * from './runtime-app-h04-sidecars'
```

`packages/schema/src/service/runtime/index.ts` append:

```ts
export { runtimeAppHostnames } from '../../global/runtime/runtime-app-h04-edge'
export {
    runtimeAppWebhookDeliveries,
    runtimeAppWebhookEndpoints,
    runtimeAppWebhookInboundDeliveries,
    runtimeAppWebhookSubscriptions,
} from '../../global/runtime/runtime-app-h04-webhooks'
export { runtimeAppCdnPurgeRequests } from '../../global/runtime/runtime-app-h04-cdn'
export {
    runtimeAppPortPublications,
    runtimeAppSidecars,
} from '../../global/runtime/runtime-app-h04-sidecars'
```

`packages/schema/src/ownership/table-ownership.ts` inside `TABLE_OWNERSHIP` add:

```ts
    // H04: runtime-app hostname requests, webhooks, CDN purge ledger, sidecars/public ports.
    runtime_app_hostnames: 'runtime',
    runtime_app_webhook_endpoints: 'runtime',
    runtime_app_webhook_inbound_deliveries: 'runtime',
    runtime_app_webhook_subscriptions: 'runtime',
    runtime_app_webhook_deliveries: 'runtime',
    runtime_app_cdn_purge_requests: 'runtime',
    runtime_app_sidecars: 'runtime',
    runtime_app_port_publications: 'runtime',
```

`SHARED_TABLES`: update the EXISTING `ingress_routes` entry readers to include `'runtime'` (do NOT add a
duplicate entry) and append read-only readers for the URL read model (runtime may SELECT, project/fleet remain writers):

```ts
    // existing ingress_routes entry: readers: ['project', 'runtime'],
    // reason append: runtime-app URL read model lists routes targeting the workload service read-only.
    { table: 'project_domains', writer: 'project', readers: ['runtime'], reason: 'runtime-app URL read model lists the workload service\'s own hostnames and must not write project domain rows.' },
    { table: 'service_domain_mappings', writer: 'project', readers: ['runtime'], reason: 'runtime-app URL read model lists the workload service\'s own domain mappings read-only.' },
    { table: 'domain_certificates', writer: 'project', readers: ['runtime'], reason: 'runtime-app URL read model reports probed TLS certificate metadata read-only.' },
    { table: 'tls_certificate_versions', writer: 'fleet', readers: ['runtime'], reason: 'runtime-app URL read model reports active assigned TLS certificate metadata read-only.' },
    { table: 'tls_certificate_assignments', writer: 'fleet', readers: ['runtime'], reason: 'runtime-app URL read model resolves hostname TLS assignments read-only.' },
```

### Runtime-app module wiring (applied in tree)

`apps/api/tier/runtime/src/modules/runtime-app/runtime-app.module.ts` imports and spreads the H04 provider arrays
(existing H01–H03 imports preserved):

```ts
import {
    RUNTIME_APP_CDN_CONTROLLERS,
    RUNTIME_APP_CDN_PROVIDERS,
} from './runtime-app.cdn.providers'
import {
    RUNTIME_APP_GATEWAY_CONTROLLERS,
    RUNTIME_APP_GATEWAY_PROVIDERS,
} from './runtime-app.gateway.providers'
import {
    RUNTIME_APP_NETWORK_CONTROLLERS,
    RUNTIME_APP_NETWORK_PROVIDERS,
} from './runtime-app.network.providers'
import {
    RUNTIME_APP_PORTS_CONTROLLERS,
    RUNTIME_APP_SIDECARS_CONTROLLERS,
    RUNTIME_APP_SIDECARS_PROVIDERS,
} from './runtime-app.sidecars.providers'
import {
    RUNTIME_APP_WEBHOOK_CONTROLLERS,
    RUNTIME_APP_WEBHOOK_PROVIDERS,
    RUNTIME_APP_WEBHOOK_PUBLIC_CONTROLLERS,
} from './runtime-app.webhooks.providers'

// controllers: [...existing,
//   ...RUNTIME_APP_NETWORK_CONTROLLERS,
//   ...RUNTIME_APP_WEBHOOK_CONTROLLERS,
//   ...RUNTIME_APP_WEBHOOK_PUBLIC_CONTROLLERS,
//   ...RUNTIME_APP_CDN_CONTROLLERS,
//   ...RUNTIME_APP_SIDECARS_CONTROLLERS,
//   ...RUNTIME_APP_PORTS_CONTROLLERS,
//   ...RUNTIME_APP_GATEWAY_CONTROLLERS]
// providers: [...existing,
//   ...RUNTIME_APP_NETWORK_PROVIDERS,
//   ...RUNTIME_APP_WEBHOOK_PROVIDERS,
//   ...RUNTIME_APP_CDN_PROVIDERS,
//   ...RUNTIME_APP_SIDECARS_PROVIDERS,
//   ...RUNTIME_APP_GATEWAY_PROVIDERS]
```

`runtime-app.gateway.providers.ts` provides `AppInstanceService` over `GlobalDatabaseService` (direct factory, no
`CorePlatformIngressModule` import needed); `runtime-app.webhooks.providers.ts` provides
`serviceLifecycle(RuntimeAppWebhookOutboundWorker)`; `runtime-app.sidecars.providers.ts` provides
`serviceLifecycle(RuntimeAppH04GcWorker)` and `RuntimeAppPortExposurePort`/`RuntimeAppSidecarEnvResolver` live.

### Node-agent wiring

`apps/api/tier/node-agent/src/transport/runtime-transport.module.ts`:

- add `runtimeGatewayContract`, `runtimeNetworkContract`, `runtimeWebhooksContract`, `runtimeCdnContract`,
  `runtimeSidecarsContract` imports from `@deployer/runtime-app-contracts`; add them to the `runtimeAppContract`
  router (`gateway`, `network`, `webhooks`, `cdn`, `sidecars`).
- add `RuntimeH04Controller` (created by integration worker) to `controllers` and `RUNTIME_ROUTER` factory args/inject,
  with router groups `gateway: { tokenExchange, session, revoke }`, `network: { urlsList, hostnameAdd, ... }`,
  `webhooks: { inbound: {...}, outbound: {...} }`, `cdn: { purges: { create, list, get } }`,
  `sidecars: { list, create, ... }`. Exact router tree matches the contract router structure exported from each
  H04 contract module.
- provide `RuntimeGatewayStore` (factory `openRuntimeGatewayStore(resolveDataDir(...))`),
  `RuntimeGatewayService`, `RuntimeGatewayServer` (lifecycle `serviceLifecycle`), `RuntimeGatewayAuthProvider`,
  `RuntimeGatewayAppInstanceVerifier` live, `RuntimeH04Controller`; swap `UnixAuthProvider` provider to
  `RuntimeGatewayAuthProvider` (wrapping `WorkloadTokenVerifier`).
- `apps/api/tier/runtime/src/modules/runtime-app/runtime-app.module.ts`: import `CorePlatformIngressModule` for
  `AppInstanceService` and add new provider arrays (network, webhooks, cdn, sidecars/ports, gateway-verify, H04 GC)
  plus `RuntimeAppWebhooksPublicController` to controllers; ensure `RUNTIME_APP_H04_GC` provider lifecycle or GC hook.

### Public webhook raw body + ingress

The shared `SkipBodyParsingMiddleware` already keeps `req.rawBody` when `x-deployer-signature` is present; the public
receiver path is `POST /app-webhooks/inbound/:token` on the runtime tier. Public ingress/Traefik route snippet (primary
infra/product snippet; no `infra/**` edit by H04):

```yaml
# Runtime service HTTP route for app public webhook delivery (runtime ingress lane)
# Add a route on the runtime service's published host/path prefix `/app-webhooks/inbound/` -> svc-runtime port,
# and a matching middleware that strips hop-by-hop headers / enforces body size. Public callers sign raw bytes with
# the app endpoint signing secret (`x-deployer-signature: t=<unix>,v1=<hex>`).
```

### H02 GC hook

`RuntimeAppH04GcService.tick(now)` (sidecar TTL stop/remove and public port publication/lease expiry) is exported
from `runtime-app.sidecars.providers.ts`/`runtime-app.h04gc.service.ts`. Primary/optional H02 GC integration snippet
(no H02 GC file edit by H04): in `RuntimeAppGcWorker` tick after port-lease GC batch call
`const h04 = yield* RuntimeAppH04GcService; yield* h04.tick(new Date())` (or add a separate `RUNTIME_APP_H04_GC` env
loop if preferred).

### Env config

```ts
// packages/config/env/src/index.ts apiEnvSchema (snapshot; gateway reads process.env on node-agent)
RUNTIME_GATEWAY_ENABLED: z.string().optional(),
RUNTIME_GATEWAY_LISTEN_HOST: z.string().trim().min(1).optional(),
RUNTIME_GATEWAY_LISTEN_PORT: z.coerce.number().int().min(1).max(65535).optional(),
RUNTIME_GATEWAY_TLS_CERT_FILE: z.string().trim().min(1).optional(),
RUNTIME_GATEWAY_TLS_KEY_FILE: z.string().trim().min(1).optional(),
RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV: z.string().optional(),
RUNTIME_GATEWAY_AUDIENCE: z.string().trim().min(1).optional(),
RUNTIME_GATEWAY_TRUST_PROXY_HEADERS: z.string().optional(),
RUNTIME_GATEWAY_SESSION_TTL_SECONDS: z.string().optional(),
RUNTIME_GATEWAY_EXCHANGE_RATE_LIMIT_PER_MINUTE: z.string().optional(),
RUNTIME_GATEWAY_BODY_LIMIT_BYTES: z.string().optional(),
RUNTIME_GATEWAY_REQUEST_TIMEOUT_MS: z.string().optional(),
RUNTIME_GATEWAY_SSE_SILENCE_TIMEOUT_MS: z.string().optional(),
RUNTIME_APP_HOSTNAME_DNS_TIMEOUT_MS: z.string().optional(),
RUNTIME_APP_HOSTNAMES_MAX_PER_WORKLOAD: z.string().optional(),
RUNTIME_APP_HOSTNAME_CREATE_RATE_PER_MINUTE: z.string().optional(),
RUNTIME_APP_WEBHOOK_PUBLIC_BASE_URL: z.string().optional(),
RUNTIME_APP_WEBHOOK_MAX_ENDPOINTS: z.string().optional(),
RUNTIME_APP_WEBHOOK_MAX_SUBSCRIPTIONS: z.string().optional(),
RUNTIME_APP_WEBHOOK_APP_PORT: z.string().optional(),
RUNTIME_APP_WEBHOOK_APP_PATH: z.string().optional(),
RUNTIME_APP_WEBHOOK_FORWARD_URL_TEMPLATE: z.string().optional(),
RUNTIME_APP_WEBHOOK_DELIVERY_ENABLED: z.string().optional(),
RUNTIME_APP_WEBHOOK_DELIVERY_INTERVAL_MS: z.string().optional(),
RUNTIME_APP_WEBHOOK_DELIVERY_BATCH_SIZE: z.string().optional(),
RUNTIME_APP_WEBHOOK_DELIVERY_LEASE_MS: z.string().optional(),
RUNTIME_APP_CDN_PURGE_RATE_LIMIT_PER_HOUR: z.string().optional(),
RUNTIME_APP_PUBLIC_PORT_POOL_START: z.string().optional(),
RUNTIME_APP_PUBLIC_PORT_POOL_END: z.string().optional(),
RUNTIME_APP_PUBLIC_HOST: z.string().optional(),
RUNTIME_APP_PUBLIC_PORT_HOST: z.string().optional(),
RUNTIME_APP_PUBLIC_PORT_SCHEME: z.string().optional(),
RUNTIME_APP_PUBLIC_PORT_TTL_SECONDS: z.string().optional(),
RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD: z.string().optional(),
RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_LIMIT_PER_MINUTE: z.string().optional(),
RUNTIME_APP_SIDECAR_MAX_PER_WORKLOAD: z.string().optional(),
RUNTIME_APP_SIDECAR_CREATE_RATE_LIMIT_PER_MINUTE: z.string().optional(),
RUNTIME_APP_H04_GC_ENABLED: z.string().optional(),
RUNTIME_APP_H04_GC_INTERVAL_MS: z.string().optional(),
```

## Typed refusals / external dependencies / degraded paths

- **Gateway:** `gateway_tls_unavailable` (missing/invalid `RUNTIME_GATEWAY_TLS_CERT_FILE`/`RUNTIME_GATEWAY_TLS_KEY_FILE`,
  manual path) on enabled HTTPS bind; plaintext only on explicit loopback dev flag; auth failures 401/403 typed with
  audit rows; expiry/revocation/audience mismatch 401/412; nonce replay 409; rate limit 429; store unavailable 503.
- **URLs:** `runtime_store_unavailable` (`platform-database`); missing source reported `unavailable`/`unknown` with
  dependency+manual path, never faked verified/TLS; hostname routing `hostname_routing_unavailable`
  (`project-domain-manager`/`fleet-ingress`); DNS verify failure honest pending/failed.
- **Webhooks:** inbound 404 unknown/disabled no oracle, 401 bad/missing signature, 413 oversize, 429 rate,
  `webhook_forward_unavailable` (`app-workload-forward`); outbound `webhook_delivery_unavailable`
  (`outbound-network`), SSRF blocked refusal, retries/dead-letter, redacted errors; store 503.
- **CDN:** `cdn_host_unmanaged` (`cdn-configuration`), `cdn_provider_unavailable` (`CDN_PURGE_ENDPOINT`/
  `CDN_PURGE_TOKEN`), `idempotency_conflict` 409, rate/quota 429, store 503; dry-run no side effects.
- **Sidecars/ports:** hardening weakening reasons (`process-policy`), `secret_binding_unavailable` (`platform-secrets`),
  engine 503 (`process-engine`), `public_port_pool_unavailable` (`public-port-pool`), `port_pool_exhausted`,
  `port_lease_conflict`, `ingress_provider_unavailable` (`ingress-provider`/`fleet-ingress`), quota 429, store 503.

## Primary follow-ups for existing literals (out-of-scope test files)

These existing specs assert the pre-H04 feature/scope catalogue or procedure counts. They are outside H04
ownership; primary applies these additive expectation updates when integrating H04 (do not weaken assertions):

1. `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.spec.ts` and
   `workload-credential-lifecycle.service.spec.ts` (same directory; the "keeps shipped default scopes" exact scope array)
    - `EXPECTED_SHIPPED_SCOPES` append (catalogue order after `access_log.read`):
      `gateway.exchange`, `gateway.read`, `gateway.revoke`, `network.read`, `network.manage`, `webhooks.read`,
      `webhooks.manage`, `cdn.read`, `cdn.write`, `sidecars.read`, `sidecars.manage`.
    - `expect(WORKLOAD_TOKEN_SCOPES).toHaveLength(30)` → `41`.
    - Any test asserting `DEFAULT_WORKLOAD_TOKEN_SCOPES` equal to `EXPECTED_SHIPPED_SCOPES` stays valid once updated.
    - Both specs are outside H04 ownership; primary applies.
2. `apps/api/tier/node-agent/src/transport/runtime-foundation.spec.ts` and
   `apps/api/tier/node-agent/src/transport/runtime-transport.spec.ts`: append new features to `ALL_FEATURES` /
   `features` expected arrays and append new scopes to any exact scope list; `whoami` features assertions append
   `gateway`, `network`, `webhooks`, `cdn`, `sidecars` after `access_log`.
3. (Already updated in tree by H04 because owned) `apps/api/tier/node-agent/src/modules/runtime/services/runtime.service.spec.ts`
   joined feature string and arrays include the 5 new features; `packages/runtime-sdk/src/testing/fake-agent.spec.ts`
   literal feature arrays include the 5 new features; `apps/dashboard/src/domains/runtime-app/model.ts` + spec include
   labels/options for the 5 features/11 scopes.
4. `apps/api/tier/runtime/src/contract-surface.spec.ts` `KNOWN_UNCONTRACTED` (shared gate, outside H04 ownership):
   add the two intentional non-`runtimeDomainAppContract` routes with reasons:
    ```ts
    // H04: public signed webhook receiver (raw bytes, plain Nest route; not an oRPC domain route).
    'POST /app-webhooks/inbound/{}',
    // H04: node-signed gateway app-instance token verifier called by the node-agent gateway server, not a workload-delegated domain procedure.
    'POST /app/v1/runtime/gateway/app-instance/verify',
    ```
    (`POST /app-webhooks/inbound/{}` is served by `RuntimeAppWebhookPublicController`;
    `POST /app/v1/runtime/gateway/app-instance/verify` is served by `RuntimeAppGatewayController` for
    `runtimeGatewayAppInstanceVerifyContract`.) The same spec currently reports pre-existing/concurrent H07
    compose-stack mismatches (`docker.stacks.*` contracted vs `/stacks` served, not H04); primary resolves those
    independently. `authz-declarations.spec.ts` passed (all H04 oRPC controllers declare exactly one
    `accessDelegated`).
5. No BFF contract/module changes are needed for H04 (all new procedures are workload-facing runtime-app
   procedures/local gateway procedures); BFF `runtimeFeatureSchema`/`runtimeScopeSchema` enums widen automatically,
   so the primary BFF OpenAPI snapshot regeneration may pick up the wider enums.

## Validation actually run (final consolidated pass; targeted only — no tsc/build/install/turbo/whole-workspace/lint)

- Schema: `cd packages/schema && bun --bun vitest run src/global/runtime/runtime-app-h04-migrations.spec.ts src/global-migrations.spec.ts` → **2 files / 15 tests passed**.
- Contracts runtime-app: `cd packages/contracts/runtime-app && bun --bun vitest run` → **17 files / 150 tests passed** (includes `modules/h04-contracts.spec.ts` + updated `meta/protocol.spec.ts`).
- Runtime tier H04 combined: `cd apps/api/tier/runtime && bun --bun vitest run src/modules/runtime-app/runtime-app.network.{rules,service,controller}.spec.ts src/modules/runtime-app/runtime-app.webhooks.{rules,service,worker,public.controller}.spec.ts src/modules/runtime-app/runtime-app.cdn.{rules,service,controller}.spec.ts src/modules/runtime-app/runtime-app.sidecars.{rules,service,controller}.spec.ts src/modules/runtime-app/runtime-app.ports.{rules,service}.spec.ts src/modules/runtime-app/runtime-app.gateway.controller.spec.ts` → **16 files / 149 tests passed** (F2 3/29, F3 4/44, F4 3/41, F5 5/29, gateway 1/6).
- Node-agent H04 combined: `cd apps/api/tier/node-agent && bun --bun vitest run --hookTimeout=120000 src/local/runtime-audit-store/runtime-gateway-store.spec.ts src/modules/runtime/gateway/runtime-gateway.{rules,app-instance-verifier,auth-provider,service,server}.spec.ts src/modules/runtime/controllers/runtime-h04.controller.spec.ts src/modules/runtime/services/runtime-domain-gateway.h04.spec.ts src/modules/runtime/services/runtime-domain-gateway.service.spec.ts src/modules/runtime/services/runtime.service.spec.ts` → **10 files / 105 tests passed** (gateway core 6/49, H04 controller/domain gateway 2/12, combined 4/56).
- Runtime SDK: `cd packages/runtime-sdk && bun --bun vitest run src/client.h04.spec.ts src/testing/vectors.spec.ts src/testing/fake-agent.spec.ts src/client.h03.spec.ts src/errors.spec.ts` → **5 files / 59 tests passed**; `bun --bun scripts/generate-api-reference.ts --check` → exit 0 (`API.md` in sync).
- Protocol artifacts/gates (tsconfig override `/private/var/folders/ww/y_lt5z4s2793_9tr71_1rn0r0000gp/T/opencode/h01-tsconfig.json`):
    - `generate.ts` → exit 0, 177 artifacts (OpenAPI 104 paths / 120 operations; 175 manifest schemas).
    - `check-drift.ts` → exit 0 (`Protocol artifacts are in sync with source.`).
    - `conformance.ts --fake-agent --json` → exit 0, **314/314 pass** (85 new H04 vectors).
    - `scripts/g05/check-registry-coverage.ts --json` → exit 0, **120 procedures / 314 vectors / 0 issues**.
    - `cd packages/contracts/runtime-protocol && bun --bun vitest run src/conformance.spec.ts src/vector-schema.spec.ts src/drift.spec.ts src/openapi.spec.ts src/sse.spec.ts` → **5 files / 37 tests passed**.
- Dashboard runtime-app policy model: `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/domains/runtime-app` → **4 files / 26 tests passed**.
- Shared-gate probes (not H04-owned fixes; see follow-ups): `cd apps/api/tier/runtime && bun --bun vitest run src/authz-declarations.spec.ts src/contract-surface.spec.ts` → `authz-declarations.spec.ts` passed (all H04 controllers audited), `contract-surface.spec.ts` 2 expected failures: the 2 H04 non-`runtimeDomainAppContract` routes listed in follow-up 4 plus pre-existing H07 docker-stacks mismatches. Node-agent `runtime-transport.spec.ts` boot: 12 passed, 3 failed only on unowned feature lists; `-t "returns info"` proves module boots/listens and reports the 5 new features; `runtime-foundation.spec.ts`: 15 passed, 1 failed only on same literal.
- Formatting: touched TS files formatted per worker with targeted `bun fmt <files>`; no root-wide format/lint; no tsc/build/install/turbo/whole-workspace tests.

## Blockers / primary follow-ups

1. Apply schema barrel (`packages/schema/src/global/runtime/index.ts`), service barrel (`packages/schema/src/service/runtime/index.ts`), ownership `TABLE_OWNERSHIP` 8 new tables and `SHARED_TABLES` read-only runtime readers (update existing `ingress_routes` entry, do not duplicate) snippets above; then run `table-ownership.spec.ts`, `service-barrels.spec.ts`, schema global specs.
2. Apply out-of-ownership literal test updates in "Primary follow-ups for existing literals" above (workload-token/lifecycle specs, node-agent transport/foundation specs) and `contract-surface.spec.ts` `KNOWN_UNCONTRACTED` entries for the two H04 non-domain routes (docker stacks H07 mismatch independent).
3. Regenerate BFF OpenAPI snapshot / generated SDK / docs after H04 feature+scope enum widening (`bun --bun scripts/generate-openapi.ts`; `packages/sdk/scripts/generate-sdk.ts` as needed); no BFF module/contract code changes required by H04.
4. Optional env schema additions (`packages/config/env/src/index.ts` keys listed above); add public ingress/Traefik route for `POST /app-webhooks/inbound/:token` (snippet above); optional H02 GC hook call to `RuntimeAppH04GcService.tick` (H04 GC worker already runs independently); configure gateway TLS env (`RUNTIME_GATEWAY_*`), public webhook base URL, CDN purge provider env, public port pool/host env, sidecar/webhook worker env.
5. External/live dependencies not exercised in worktree: live Postgres migrations, Docker engine (webhook forward/sidecar/engine tests use fakes), real DNS TXT/TLS handshakes, real CDN HTTP provider (`CdnPurgeProviderPort` is reused; provider `none`/missing env refuses typed; no Cloudflare/Fastly adapter exists), real fleet/project route publishing provider (`RuntimeAppHostnameRoutePort`/`RuntimeAppPortExposurePort` live refuse typed with manual path until ingress provider wired), platform-secret env-ref binding resolution for sidecars (`RuntimeAppSidecarEnvResolver` live refuses `secret_binding_unavailable` with manual path), gateway listener disabled by default and requires TLS cert/key env (loopback plaintext only explicit dev flag). App-instance gateway sessions can use session/revoke endpoints but are refused workload proxy (`gateway_workload_principal_required`, 403); use workload tokens for workload procedures. No dashboard edge UI screens beyond the updated runtime-app policy labels were added (optional product follow-up).

## Commit plan

None — manager/workers never commit or push; primary integrates, validates, commits and pushes. Suggested grouping
if useful: (1) schema slots 0334–0337 + Drizzle/spec + barrel/ownership snippets; (2) contracts/registry + protocol
artifacts/vectors/fake-agent/docs + SDK client/fake-agent/tests/API.md; (3) runtime tier H04 modules + module wiring

- dashboard labels; (4) node-agent gateway core/controller/domain gateway/transport wiring + local store;
  (5) `docs/feature-wave/H04-integration.md`.
