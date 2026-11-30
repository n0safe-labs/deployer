# 18 — Ingress lanes, domains and the public edge

How a hostname becomes a router, how the platform publishes those routers, and what a
public domain needs from the edge provider. This is the model the Network page and the
group/service domain fields write into.

## 18.1 The three lanes

Every stack answers on three lanes, least exposed first:

| Lane | Listener | Host grammar | Default |
| --- | --- | --- | --- |
| `local` | loopback, port 80 | `<label>.deployer.localhost` | always on |
| `private` | each node's mesh address, port 8001 | `<label>.deployer.internal` | opt-in |
| `public` | no listener; an edge provider carries it | `<label>.<lane domain>` | opt-in |

`local` and `private` are `web` + `api` + `setup` + workload labels. The public lane is
carried by one provider for the whole stack (`direct` opens a port; `cloudflare-tunnel`
dials out). The lane state lives in the replicated cluster settings (`ingress.lanes`),
not in one node's SQLite.

The console is `<web host>` on whichever lane serves it; the dashboard calls the API on
the sibling `api.<same domain>` (see 18.4). Publishing the console on the public lane is
a separate switch (`consoleVisibility`), private by default.

## 18.2 Where routes come from

One builder (`TraefikIngressConfigService.buildDynamicConfig`) turns the lanes plus the
database into the complete dynamic configuration:

- platform routes: `api`, `web`, the console path, `setup`;
- deployments and previews (`PlatformRoutesSource`);
- per-service and group domains (`traefikServiceConfigs` and their targets);
- explicit public hostnames (`publicHosts`).

Each route becomes one router per visible lane, on that lane's entrypoint only. A route
with `visibility: private` simply has no public router.

### Platform surfaces

The platform's own surfaces have a default host per lane (`web.<domain>`, `api.<domain>`)
and can be moved in the UI (**Network → Platform surfaces**):

- **Console**: on/off, and an optional host. Off means no dashboard route is published;
  the API's HTML console at `/manage/web-app` still exists.
- **API**: an optional host (it may differ from the console's) and an optional path
  (`/api`). The path exists on the public lane only and is stripped before the request
  reaches the API, so one domain can serve the console at `/` and the API under `/api`.
- The console has no path option: it is served at its host root (Next needs a build-time
  `basePath`; the API path is dynamic).

The console's server reads `GET /network/platform` (public, hostnames only) and injects
the API origin before the app's bundles run, so moving the API to another host needs no
dashboard rebuild. A custom host still needs DNS pointing at the tunnel and a certificate
that covers it.

## 18.3 How the ingress receives it

Two shapes, one source:

- **Platform-owned ingress (swarm).** Traefik's static config uses the HTTP provider and
  polls `GET /internal/ingress/traefik-config` (authenticated with the derived ingress
  token). Nothing is written to disk.
- **Deployment-owned ingress (compose / operator).** Traefik has no HTTP provider, only
  `--providers.file.directory`. `ManagedIngressConfigPublisher` (in
  `TraefikCoreModule`) builds the same config every 10s and writes it atomically to
  `<TRAEFIK_CONFIG_BASE_PATH>/dynamic-lanes.yml`. Only the process that mounts the volume
  writes; YAML because the file provider does not load `.json` dynamic files.

The setup handover still writes `dynamic-api.yml` / `dynamic-web.yml` / `dynamic-setup.yml`
for the local lane during onboarding; the generated file owns every lane, including those
three hosts, and per-service domains.

## 18.4 Several domains, one auth surface

A stack can be reached on the loopback domain, the mesh domain and one or more public
domains. Nothing lists them:

- **Trusted origins** are the configured list plus the console siblings of the host the
  request arrived on (`api.<parent>` ⇒ `web.` / `setup.` / `dashboard.` / bare parent),
  matched by host, not scheme, because TLS terminates at the edge.
- **CORS** applies the same sibling rule per request (`apiHost` = the request's `Host`).
- **Session cookies are host-only.** A pinned `Domain=` could only be valid on one domain;
  host-only lets `web.a` → `api.a` and `web.b` → `api.b` both sign in. Each domain has its
  own session, which is the correct model for independent public domains.

## 18.5 The public lane on Cloudflare

Prerequisites:

1. the zone is active on Cloudflare (nameservers delegated);
2. a DNS account token with Zone:Read, DNS:Edit, Account → Cloudflare Tunnel:Edit,
   Account Settings:Read;
3. "Run tunnels" enabled on that account;
4. outbound TCP 443 to Cloudflare (the provider forces `--protocol http2`; the host cannot
   enlarge the QUIC receive buffer).

Serving creates one tunnel named after the stack, routes `*.<lane domain>` to
`deployer-traefik:8002`, writes a proxied CNAME `*.<lane domain> → <tunnelId>.cfargotunnel.com`,
stores the run token in the cluster settings, and publishes the connector spec (compose
launcher runs `cloudflared`; swarm reconciles the connector service). No node opens an
inbound port.

### The app checks and prepares the zone

A new or changed lane domain is guarded: the edge only creates a tunnel when the chosen
Cloudflare account owns the domain's zone. The console checks before it submits and the
server re-checks, so a domain pointed at the wrong account is refused, not written nowhere.

- `GET /network/domain` (`inspect`) answers:
  - `zone` — the domain is a zone this account owns; serve can write its records;
  - `parent-zone` — the parent is here and the domain is not a zone yet;
  - `missing` — this account owns neither; serving is refused with the reason.
- `POST /network/domain/prepare` (`prepare`) writes the NS delegation in the parent
  (idempotently, marked). It does **not** create a child zone: Cloudflare's zone API
  rejects subdomains (`1116`), and subdomain setup is an Enterprise-only feature. On
  lower plans the second-level wildcard cannot be a zone at all; serve the parent
  (`sebille.dev`, no subdomain) for a free first-level certificate, or add Advanced
  Certificate Manager / Total TLS.
- Every record the platform writes carries the tag `deployer` and the comment
  `managed by deployer` (lane wildcards, tunnel CNAMEs, the delegation). `inspect` reads
  that back as `managedByDeployer`, so the console can say the delegation was created
  here.

### TLS is certificate coverage, not tunnel health

Cloudflare terminates TLS. It only presents a certificate for names a certificate covers:
Universal SSL covers the apex and **one** wildcard level.

| Lane domain | Hosts | TLS |
| --- | --- | --- |
| `sebille.dev` | `*.sebille.dev` (first level) | Universal SSL, free |
| `deployer.sebille.dev` | `*.deployer.sebille.dev` (second level) | needs its own zone, or ACM + Total TLS |

So "Healthy, 1 connection" means the tunnel is up; HTTPS can still fail at the handshake
if no certificate covers the host. Options, in order of preference:

1. give the lane domain its own Cloudflare zone (free, keeps the hostnames);
2. use a first-level lane domain (free, claims that zone's wildcard);
3. buy Advanced Certificate Manager + Total TLS.

Verify with `openssl s_client -connect web.<domain>:443 -servername web.<domain>`; a
handshake failure with no peer certificate is a coverage problem, not a connector problem.

## 18.6 Per-application domains

Any service can carry its own FQDN(s) in addition to `<label>.<lane domain>`; the ingress
emits a public router for each. Two conditions still apply:

1. DNS for that name must reach the tunnel (an explicit proxied CNAME to
   `<tunnelId>.cfargotunnel.com` or a wildcard that covers it);
2. Cloudflare must hold a certificate for it — a proxied hostname in a Cloudflare zone
   (first-level is free), Cloudflare for SaaS custom hostnames for customer domains, or
   the `direct` edge with ACME for domains outside Cloudflare.

## 18.7 When the edge refuses

Provider refusals are typed: `FleetUpstreamFailed` (502) carries the provider's sentence
through the fleet and BFF to the browser. The last failed operation is stored in the
cluster settings (`ingress.edge.failure`) and stays on the lane as `edge.detail` until the
next successful serve/teardown, so the reason survives the toast and a reload.

A tunnel cannot be deleted while connectors are connected (Cloudflare `1022`). Teardown
therefore turns the lane off and converges the ingress first, then deletes; the delete
retries `1022` briefly, and a remaining refusal restores the lane so the operation can be
retried.

## 18.8 Checks

```sh
# inside the platform network
curl -H 'Host: web.deployer.localhost'   http://deployer-traefik:80/
curl -H 'Host: web.deployer.sebille.dev' http://deployer-traefik:8002/
curl -H 'Host: api.deployer.sebille.dev' http://deployer-traefik:8002/network/overview

# from outside, once TLS is covered
openssl s_client -connect web.deployer.sebille.dev:443 -servername web.deployer.sebille.dev
```
