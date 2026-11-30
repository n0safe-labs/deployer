# 22a — Middleware kind catalog (Traefik v3.6.10)

> **Status:** target catalog for the registry in `22-network-middleware.md` §3. It is
> the data the registry ships, not an implementation of it.
> **Pinned runtime:** `traefik:v3.6.10`.
> **Scope:** HTTP only. TCP/UDP middlewares are out of scope, as in doc 22.

The pin is not a constant in one place; it is three that must agree:

| Evidence | Value |
| --- | --- |
| `packages/config/env/src/index.ts` (`DEPLOYER_TRAEFIK_IMAGE`, `MANAGED_TRAEFIK_IMAGE`, `managedTraefik.image`) | `zod.string().min(1).default('traefik:v3.6.10')` |
| `infra/docker/compose/common/api/docker-compose.config.yml` line 25 | `${DEPLOYER_TRAEFIK_IMAGE:-traefik:v3.6.10}` |
| `apps/api/shared/src/core/modules/supervisors/platform/traefik.supervisor.ts` | `image: () => env.get('DEPLOYER_TRAEFIK_IMAGE')` |
| `packages/platform-supervisors/src/traefik/traefik-supervisor.ts` | GLOBAL swarm service, HTTP provider only, 5 s poll, no docker/file provider |
| `infra/docker/compose/common/traefik/docker-compose.config.yml` | compose-managed ingress: docker + file provider, lanes on `:80` / `:8001` / `:8002` |

Consequence for requirements: every kind may assume **3.6**, because the supervisor
refuses to run an older image (`MANAGED_TRAEFIK_IMAGE` comment: `>= v3.6 required`).
A kind that needs a field introduced after 3.6 is not shippable against this pin.

The registry contract (`MiddlewareKind`, `Requirements`, `CapabilityFacts`) is doc 22
§3. This catalog adds three things that contract needs to say out loud:

1. **There is no TLS-phase middleware.** TLS is a router property
   (`routers.*.tls.certResolver`, `entrypoints.public.http.redirections`) and an
   entrypoint property. `redirectScheme` is a *request* middleware. Calling it
   "tls phase" would hide that it can loop behind a TLS-terminating edge.
2. **`weighted` is a service, not a middleware.** `RenderedMiddleware.attach` already
   has `'service'`; `LaneTraefikConfig.http.services` currently types every value as
   `{ loadBalancer: { servers } }` (`lane-traefik-config.ts` line 108-110) and must
   widen to a union before a weighted render can be published.
3. **`errors` needs a service reference.** It is the only middleware kind whose config
   names another Traefik object. `RenderContext` needs a resolver for it, and the
   publisher needs the referenced service in the same document.

---

## 1. Phases and direction

Phase is request-order. Traefik walks a chain in declared order on the request and in
reverse on the response, so a low phase sees the backend's response last.

| Phase | Bucket | Request direction | Response direction |
| --- | --- | --- | --- |
| 0 | redirect / path rewrite | router-level, before the backend target is chosen | — |
| 1 | outer security | `errors` → `ipAllowList` → one auth kind | last to see the response |
| 2 | identity and header shaping | `headers`, `cors`, `grpcWeb` | earlier than phase 1 |
| 3 | admission control | `buffering`, `rateLimit`, `inFlightReq` | — |
| 4 | resilience | `retry`, `circuitBreaker` | — |
| 5 | response transform | `compress` | first to see the response |
| — | structural | `chain`, `weighted` | not chain entries |

Within phase 1 the sub-order is fixed: `errors` first (it must observe the auth
refusal), then `ipAllowList`, then `basicAuth`/`digestAuth`/`forwardAuth`. A chain
that puts auth before `ipAllowList` is accepted with a warning: it lets an
unauthenticated client consume auth work.

`redirectScheme`/`redirectRegex` are rendered by the route's `redirects` field
(doc 22 §2.4), prepended ahead of phase 0; the registry also exposes them as kinds so
an imported legacy middleware row can be represented, but the compiler refuses a
scheme redirect both on the route and inside a chain.

---

## 2. Catalog summary

`TLS`: `req` = refuse without a TLS-serving lane, `warn` = works but warns on a plain
lane, `—` = irrelevant. `State`: `per-task` = one counter per ingress task, so an
N-node ingress allows N×; `per-router` = one circuit per router; `—` = stateless.
`Secret`: reads secret material. `Egress`: dials an address from the ingress.

| id | attach | phase | Traefik | TLS | State | Secret | Egress |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `redirectScheme` | middleware | 0 | ≥3.0 | req (to `https`) | — | — | — |
| `redirectRegex` | middleware | 0 | ≥3.0 | warn (cross-host) | — | — | — |
| `stripPrefix` | middleware | 0 | ≥3.0 | — | — | — | — |
| `addPrefix` | middleware | 0 | ≥3.0 | — | — | — | — |
| `replacePath` | middleware | 0 | ≥3.0 | — | — | — | — |
| `replacePathRegex` | middleware | 0 | ≥3.0 | — | — | — | — |
| `ipAllowList` | middleware | 1 | ≥3.0 | — | — | — | — |
| `basicAuth` | middleware | 1 | ≥3.0 | warn | — | yes | — |
| `digestAuth` | middleware | 1 | ≥3.0 | warn | — | yes | — |
| `forwardAuth` | middleware | 1 | ≥3.0 | warn (req for mTLS) | — | if mTLS | yes |
| `errors` | middleware | 1 | ≥3.0 | — | — | — | — |
| `headers` | middleware | 2 | ≥3.0 | req for HSTS | — | — | — |
| `cors` | middleware (`headers`) | 2 | ≥3.0 | — | — | — | — |
| `grpcWeb` | middleware | 2 | ≥3.0 | — | — | — | — |
| `buffering` | middleware | 3 | ≥3.0 | — | — | — | — |
| `rateLimit` | middleware | 3 | ≥3.5 (Redis) | — | per-task unless Redis | if Redis | if Redis |
| `inFlightReq` | middleware | 3 | ≥3.0 | — | per-task | — | — |
| `retry` | middleware | 4 | ≥3.0 | — | — | — | — |
| `circuitBreaker` | middleware | 4 | ≥3.3 (`responseCode`) | — | per-router | — | — |
| `compress` | middleware | 5 | ≥3.0 | — | — | — | — |
| `chain` | middleware | — | ≥3.0 | — | — | — | — |
| `weighted` | **service** | — | ≥3.0 | — | — | — | — |

Baseline for every row is the pinned `3.6.10`; the "Traefik" column records only the
first minor that made the *kind* valid, not the pin.

**Image check.** A single dynamic document containing every value in §8.1 (all
middleware kinds, a `chain`, an `errors` service and a `weighted` service) was loaded
by the local `traefik:v3.6` image with the file provider and `log.level=DEBUG`: no
`ERR` and no `WRN` line, and every middleware appears in the `Configuration received`
dump with its keys intact. The local tag is `v3.6` (the pin is the `v3.6.10` patch of
the same minor), so this proves key acceptance, not patch-level behaviour. It also
shows the image is a floor, not the contract: Traefik accepts combinations this
catalog refuses on purpose (see §8.2), so the golden tests must assert the refusals,
not delegate them to the runtime.

**Swarm mode and node count** are never per-kind requirements. Every kind renders the
same HTTP object whether the ingress is the GLOBAL swarm service
(`packages/platform-supervisors/src/traefik/traefik-supervisor.ts`, `mode: 'global'`,
one task per node) or a compose-managed container. What changes is the *state scope*:
on an N-node GLOBAL ingress a `per-task` counter exists N times, while a compose
ingress has one; `per-router` state is per router on every task. The two kinds that
name another object (`errors`, `weighted`) need a service in the same published
document, not a swarm.

---

## 3. Kind specifications

Every section gives:

- the registry id, attach point and phase;
- the typed config (`Config`), with `=` defaults and `//` constraints;
- cross-field validation the zod schema cannot express;
- the **exact value** at `http.middlewares.<id>` (or `http.services.<id>` for
  `weighted`) that `render()` returns, plus a realistic example;
- requirements against `CapabilityFacts`;
- security rules that are not negotiable.

Shared alias used below: `HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'`.

Two cross-cutting renderer rules apply to every kind:

1. **Omit defaults.** A key equal to Traefik's default is not emitted, except where
   Traefik logs a warning when it is absent (`forwardAuth.trustForwardHeader`).
2. **No empty object except `compress: {}`.** A kind whose required field is missing
   is a validation error, never a silently empty middleware.

Header maps (`headers.customRequestHeaders`, `customResponseHeaders`,
`sslProxyHeaders`, `hostsProxyHeaders`) are validated as RFC 7230 tokens and values
with no `\r`, `\n` or NUL.

---

### 3.1 `headers` — phase 2

```ts
type HeadersConfig = {
    customRequestHeaders?: Record<string, string>          // default {}
    customResponseHeaders?: Record<string, string>         // default {}
    accessControlAllowCredentials?: boolean                // default false
    accessControlAllowHeaders?: string[]                   // default []
    accessControlAllowMethods?: HttpMethod[]               // default []
    accessControlAllowOriginList?: string[]                // default []
    accessControlAllowOriginListRegex?: string[]           // Go regexp
    accessControlExposeHeaders?: string[]                  // default []
    accessControlMaxAge?: number                           // int >= 0, seconds
    addVaryHeader?: boolean                                // default false
    allowedHosts?: string[]                                // default []
    hostsProxyHeaders?: string[]                           // default []
    sslProxyHeaders?: Record<string, string>               // default {}
    stsSeconds?: number                                    // int >= 0
    stsIncludeSubdomains?: boolean                         // default false
    stsPreload?: boolean                                   // default false
    forceSTSHeader?: boolean                               // default false (refused)
    frameDeny?: boolean                                    // default false
    customFrameOptionsValue?: string                       // default ""
    contentTypeNosniff?: boolean                           // default false
    browserXssFilter?: boolean                             // default false
    customBrowserXSSValue?: string                         // default ""
    contentSecurityPolicy?: string                         // default ""
    contentSecurityPolicyReportOnly?: string               // default "" (3.5)
    publicKey?: string                                     // default "", HPKP
    referrerPolicy?: string                                // default ""
    permissionsPolicy?: string                             // default ""
    isDevelopment?: boolean                                // default false (refused on public)
}
```

**Validation**

- `stsSeconds > 0` requires `facts.tls !== 'none'`; `forceSTSHeader` is refused (sends
  HSTS on plain HTTP, which browsers ignore and which hides the missing TLS lane).
- `frameDeny` and `customFrameOptionsValue` are exclusive (product rule: Traefik lets
  the custom value override `frameDeny`, so accepting both hides which one wins).
- `browserXssFilter` and `customBrowserXSSValue` are exclusive (same reason).
- `accessControlAllowCredentials: true` with `"*"` in `accessControlAllowOriginList` or
  `accessControlAllowOriginListRegex` is refused (the CORS spec forbids it; Traefik
  would emit an unusable response).
- CORS origin regexes are Go regexp; `null` origin is not supported by Traefik v3.
- `customRequestHeaders` may not contain `Host` (routing authority; use
  `passHostHeader` on the service) and may not set `X-Forwarded-For`,
  `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Real-Ip`, `X-Forwarded-Prefix` or
  `X-Forwarded-Tls-Client-Cert*` (spoofing the ingress's own trust chain).
  Removing one of those (`""`) is allowed.
- At most one `headers` render per chain; `cors` merges into it (§3.13).
- `isDevelopment: true` is refused on the `public` lane: it disables `allowedHosts`,
  SSL and STS checks.

**Render**

```json
{
  "headers": {
    "stsSeconds": 31536000,
    "stsIncludeSubdomains": true,
    "stsPreload": true,
    "contentTypeNosniff": true,
    "frameDeny": true,
    "referrerPolicy": "strict-origin-when-cross-origin",
    "permissionsPolicy": "camera=(), microphone=(), geolocation=()",
    "customResponseHeaders": { "X-Content-Type-Options": "nosniff" }
  }
}
```

**Requirements:** Traefik ≥3.0 (`contentSecurityPolicyReportOnly` present since 3.5);
TLS required only when `stsSeconds > 0`; no state, no secret, no egress.

**Security**

- HSTS is a commitment: a wrong `stsPreload` cannot be undone quickly. Require an
  acknowledgement for `stsSeconds >= 31536000 && stsPreload`.
- On `tls: 'edge'`, the ingress sees HTTP. A `headers` kind that needs to know the
  original scheme must set `sslProxyHeaders: { "X-Forwarded-Proto": "https" }` **and**
  the edge must overwrite that header. Without the edge, a client can send it.
- `customResponseHeaders` with `""` deletes a header; `customRequestHeaders` with `""`
  deletes a request header. Both are how an operator removes `Server` or a leaked
  `X-Powered-By`, not how they add one.
- `publicKey` (HPKP) is still accepted by 3.6 but is a footgun: a wrong pin bricks the
  site for the pin lifetime. Refuse unless an explicit capability is held.

---

### 3.2 `redirectScheme` — phase 0

```ts
type RedirectSchemeConfig = {
    scheme: 'http' | 'https'          // required
    port?: string                     // numeric string, default "" (Traefik: string, not number)
    permanent?: boolean               // product default true (Traefik default false)
}
```

**Validation**

- Route-level only. A chain entry is allowed for legacy rows but the compiler refuses
  it when the route also carries a `scheme` redirect.
- `scheme: 'https'` requires `facts.tls !== 'none'`.
- `scheme: 'https'` on `facts.tls === 'acme'` is refused: when the public edge asks
  Traefik for certificates, the supervisor already declares
  `--entrypoints.public.http.redirections.entrypoint.to=public-tls` and
  `scheme=https` (`platform-supervisors/src/traefik/traefik-supervisor.ts`), so a
  router-level redirect is redundant and can loop.
- `scheme: 'https'` on `facts.tls === 'edge'` requires the edge to set
  `X-Forwarded-Proto: https` (the `direct` edge does; a tunnel does). Otherwise the
  middleware sees `http` forever and loops.
- `scheme: 'http'` on `tls !== 'none'` is refused (downgrade).
- `port` must be a decimal string in 1–65535.

**Render**

```json
{ "redirectScheme": { "scheme": "https", "permanent": true } }
```

**Requirements:** ≥3.0; TLS lane for `https`; stateless.

**Security:** an `https` redirect is an open redirect only if `port` points elsewhere;
a `http` redirect is a downgrade. Never render a scheme redirect on a host whose
certificate does not cover it — the browser gets a redirect it cannot follow.

---

### 3.3 `redirectRegex` — phase 0

```ts
type RedirectRegexConfig = {
    regex: string            // required, Go regexp
    replacement: string      // required, Go Expand syntax (${1}, not $1x)
    permanent?: boolean      // product default true (Traefik default false)
}
```

**Validation**

- Regex compiles with Go `regexp` semantics (RE2: no backreferences, no lookbehind).
- `replacement` for a cross-host redirect must parse as an absolute `http(s)` URL.
- The rule must not match its own output: compile the replacement and refuse
  `regex.test(replacement)` unless `permanent` is false and the operator acknowledges
  a loop.
- Refuse `replacement` hosts outside the route's hosts, the lane domains and an
  allow-list of external origins (`open redirect`).
- `replacement` must not contain a raw control character.

**Render**

```json
{
  "redirectRegex": {
    "regex": "^https?://shop\\.example\\.com/(.*)",
    "replacement": "https://www.example.com/${1}",
    "permanent": true
  }
}
```

**Requirements:** ≥3.0; stateless. A cross-host redirect to `https` needs certificate
coverage at the edge; the registry does not verify DNS.

**Security:** open redirect is the dominant risk. Restrict the replacement host, and
never interpolate a query value or header into it. Traefik applies the middleware
before routing to the backend, so 3xx responses leave the platform's observability.

---

### 3.4 `stripPrefix` — phase 0

```ts
type StripPrefixConfig = {
    prefixes: string[]       // required, min 1; each starts with "/"
    // forceSlash: REMOVED in Traefik v3 — not in the schema
}
```

**Validation**

- Each prefix starts with `/`, has no `..`, no query/fragment, no trailing `/`
  (except `/`).
- Warning when the matcher does not carry the prefix (stripping a path the router
  never matched hides intent).
- Warning when `stripPrefix` and `addPrefix` carry the same string in one chain
  (a no-op that hides intent).
- At most one `stripPrefix` per chain.

**Render**

```json
{ "stripPrefix": { "prefixes": ["/api"] } }
```

Traefik also sets `X-Forwarded-Prefix` to the stripped value. That header is part of
the trust chain: a backend or `forwardAuth` that reads it must know only Traefik wrote
it.

**Requirements:** ≥3.0; stateless.

**Security:** stripping changes which backend path is reached, so it can bypass a
backend's own path-based authorization. Combine with `ipAllowList`/auth in phase 1,
never after. On a platform host, `RESERVED_PATHS` (doc 22 §4.2) is checked against the
prefix before stripping.

---

### 3.5 `addPrefix` — phase 0

```ts
type AddPrefixConfig = {
    prefix: string           // required, starts with "/"
}
```

**Validation:** one per chain; `prefix` starts with `/`, no `..`, no query/fragment;
`stripPrefix` + `addPrefix` of the same string is a warning.

**Render**

```json
{ "addPrefix": { "prefix": "/v1" } }
```

**Requirements:** ≥3.0; stateless.

**Security:** the backend sees a path it did not receive from the router; a backend
that authorizes on path prefix can be bypassed by adding a trusted prefix. Do not use
`addPrefix` to reach an admin path.

---

### 3.6 `replacePath` — phase 0

```ts
type ReplacePathConfig = {
    path: string             // required, starts with "/"
}
```

**Validation:** exclusive with `replacePathRegex` in the same chain; `path` starts
with `/` and contains no query/fragment; a static replacement that collapses every
route to one path is a warning.

**Render**

```json
{ "replacePath": { "path": "/healthz" } }
```

Traefik stores the original path in `X-Replaced-Path`.

**Requirements:** ≥3.0; stateless.

**Security:** all requests reach one backend path; the backend loses the original
routing signal except `X-Replaced-Path`, which the client can forge if the middleware
is skipped. Never use it to reach an unauthenticated internal endpoint.

---

### 3.7 `replacePathRegex` — phase 0

```ts
type ReplacePathRegexConfig = {
    regex: string            // required, Go regexp
    replacement: string      // required, Go Expand syntax
}
```

**Validation:** exclusive with `replacePath`; regex compiles; replacement uses `${1}`
form (the `$1x` ambiguity is a Go `Expand` trap); refuse a replacement that does not
start with `/`.

**Render**

```json
{
  "replacePathRegex": {
    "regex": "^/old/(.*)",
    "replacement": "/new/${1}"
  }
}
```

**Requirements:** ≥3.0; stateless.

**Security:** same path-confusion risk as `replacePath`, plus a regex that is too
broad can rewrite an auth path. RE2 makes ReDoS impossible, but catastrophic
expansion is still possible in the replacement.

---

### 3.8 `ipAllowList` — phase 1

```ts
type IPAllowListConfig = {
    sourceRange: string[]                    // required, min 1; IP or CIDR
    ipStrategy?: {
        depth?: number                       // int >= 0, default 0
        excludedIPs?: string[]               // default []
        ipv6Subnet?: number                  // 1..128 (3.4)
    }
    rejectStatusCode?: number                // 100..599, default 403 (3.6)
}
```

**Validation**

- Every `sourceRange` parses as IPv4/IPv6 address or CIDR; normalize host addresses to
  `/32`/`/128` for stable diffs.
- `depth > 0` and `excludedIPs` together: refuse (Traefik ignores `excludedIPs` when
  `depth` is set; accepting both hides a dead setting).
- `ipv6Subnet` outside 1–128 is refused by Traefik at middleware creation; validate
  first.
- `sourceRange` empty is refused: Traefik logs `sourceRange is empty,
  IPAllowLister not created` and the router fails, so an empty allow-list is an
  outage, not a deny-all.
- `ipStrategy` requires a trusted-proxy client-IP fact (decision K1); on a tunnel lane
  or a direct lane without `forwardedHeaders.trustedIPs`, refuse (see Security below).

**Render**

```json
{
  "ipAllowList": {
    "sourceRange": ["10.0.0.0/8", "192.168.0.0/16", "2001:db8::/32"],
    "ipStrategy": { "depth": 1, "ipv6Subnet": 64 },
    "rejectStatusCode": 403
  }
}
```

**Requirements:** ≥3.0 (`ipv6Subnet` present since 3.4, `rejectStatusCode` since
3.6); stateless; no secret; no egress.

**Security**

- Deny-by-default is only real if the middleware is present on **every** router that
  reaches the backend. A route without the chain is an allow-all route, so the
  registry must report it (doc 22 §7 impact).
- `depth`/`excludedIPs` read `X-Forwarded-For`. Without an entrypoint
  `forwardedHeaders.trustedIPs` that names the edge/tunnel, the value is either
  stripped (depth returns empty) or client-controlled. Both are wrong. The supervisor
  does not set `forwardedHeaders.trustedIPs` today, so `ipStrategy` must be refused
  until it does.
- Behind `cloudflare-tunnel`, the TCP peer is the connector. Any IP rule without a
  trusted forwarded-header mapping sees one address for every client; the allow-list
  becomes "the tunnel" and the deny-list denies everyone or no one. Capability facts
  must carry the lane's client-IP source.
- `rejectStatusCode: 404` hides the endpoint; `403` is honest. 5xx is wrong (it looks
  like a backend failure and triggers retries/circuit breakers upstream).

---

### 3.9 `basicAuth` — phase 1

```ts
type BasicAuthConfig = {
    users?: string[]          // ["name:$2y$..."] — htpasswd lines
    usersFile?: string        // absolute path inside the ingress container
    secretRef?: string        // product-level: resolve to users at render time
    realm?: string            // default "traefik"
    headerField?: string      // default ""; injects the authenticated user
    removeHeader?: boolean    // product default true (Traefik default false)
}
```

**Validation**

- Exactly one source: inline `users` (or `secretRef` resolving to one) or
  `usersFile`. Traefik merges both, with `users` winning; the registry refuses the
  ambiguity.
- At least one user; each line matches `^[^:]+:(\$|{SHA})[^:]*$`; accepted hash
  prefixes `$2y$`, `$2b$`, `$2a$`, `$apr1$`, `$1$` (MD5), `{SHA}`. Warn on
  `$apr1$`/`$1$`/`{SHA}`; prefer bcrypt cost ≥ 10.
- `realm` has no `"`, `\`, CR/LF.
- `secretRef` requires `facts.secretsAvailable`; refuse at save time, not compile.
- Cannot coexist with `digestAuth` or `forwardAuth` in one chain (one auth kind).
- `headerField` must be RFC 7230 token; the injected value is the username, never
  trusted from the client.

**Render**

```json
{
  "basicAuth": {
    "users": ["ops:$2y$10$Q2b7...c0K"],
    "realm": "deployer",
    "headerField": "X-Authenticated-User",
    "removeHeader": true
  }
}
```

**Requirements:** ≥3.0; stateless; `secret: true`; TLS warning on plain lanes.

**Security**

- Basic credentials are base64, not encryption. On `local`/`private` plain HTTP they
  cross the network readable; on the public lane require TLS. If `facts.tls === 'none'`
  and the route is public, refuse.
- Hashes are offline-crackable if the published document leaks. The compiled config is
  served to every ingress task and returned by `GET /ingress/compiled`; the API must
  redact `users` on read and the snapshot table must treat the column as secret.
- `usersFile` requires a file mounted into the ingress task. The supervisor mounts only
  the ACME storage volume today, so `usersFile` is unsupported until a secret volume
  exists; `secretRef` → inline `users` is the supported path.
- `removeHeader: true` prevents the backend from receiving `Authorization` and
  re-using it. `headerField` is only trustworthy if the backend is reachable solely
  through this router; a direct mesh address bypasses it.

---

### 3.10 `digestAuth` — phase 1

```ts
type DigestAuthConfig = {
    users?: string[]          // ["name:realm:hash"]
    usersFile?: string
    secretRef?: string
    realm?: string            // default "traefik"
    headerField?: string
    removeHeader?: boolean    // product default true
}
```

**Validation:** same source exclusivity and one-auth-kind rule as `basicAuth`; each
line is `name:realm:hash` (`htdigest`), not `name:hash`; the realm in the line and
`realm` should agree (warning); `secretRef` requires the secret store.

**Render**

```json
{
  "digestAuth": {
    "users": ["ops:deployer:5f4dcc3b5aa765d61d8327deb882cf99"],
    "realm": "deployer",
    "removeHeader": true
  }
}
```

**Requirements:** ≥3.0; stateless; secret; TLS warning.

**Security:** digest avoids sending the password, but MD5-based digest is weak by
modern standards; prefer `basicAuth` over TLS or `forwardAuth`. Same redaction and
header-injection rules as `basicAuth`.

---

### 3.11 `forwardAuth` — phase 1

```ts
type ForwardAuthConfig = {
    address: string                         // required, absolute http(s) URL
    trustForwardHeader?: boolean            // default false; deprecated, always emitted
    authResponseHeaders?: string[]          // default [] — copied to the upstream request
    authResponseHeadersRegex?: string       // Go regexp, default ""
    authRequestHeaders?: string[]           // default [] — copied to the auth request
    addAuthCookiesToResponse?: string[]     // default []
    forwardBody?: boolean                   // default false
    maxBodySize?: number                    // default -1 (product default 1048576)
    maxResponseBodySize?: number            // default -1 (3.6; product default 65536)
    headerField?: string                    // default ""
    preserveLocationHeader?: boolean        // default false
    preserveRequestMethod?: boolean         // default false
    tls?: {
        ca?: string
        cert?: string
        key?: string
        insecureSkipVerify?: boolean        // default false (refused when true)
        // caOptional: REMOVED in v3
    }
}
```

**Validation**

- `address` is absolute, scheme `http`/`https`, no credentials, no fragment. Host must
  be reachable from the ingress (`facts.canDial(address)`), and an internal
  metadata/link-local address is refused (SSRF, even for an operator-supplied value).
- `tls.cert` and `tls.key` are both present or both absent; `insecureSkipVerify: true`
  is refused (a TLS check that checks nothing).
- `trustForwardHeader: true` on the public lane is refused; on private lanes it
  requires the entrypoint to sanitize `X-Forwarded-*` and is a warning that the
  option is deprecated.
- `trustForwardHeader` is **always emitted** (`true` or `false`): when absent Traefik
  logs a startup warning and applies a legacy behaviour that forwards some
  `X-Forwarded-*` headers untouched.
- `authResponseHeaders` and `authResponseHeadersRegex` are exclusive in this registry
  (Traefik allows both; two overlapping copy rules are unreadable).
- `maxBodySize`/`maxResponseBodySize` are `-1` or `>= 0`.
- `forwardBody: true` with `maxBodySize: -1` is refused (unbounded body buffering).
- One auth kind per chain.

**Render**

```json
{
  "forwardAuth": {
    "address": "http://auth.internal:9000/verify",
    "trustForwardHeader": false,
    "authResponseHeaders": ["X-User-Id", "X-User-Roles"],
    "authRequestHeaders": ["Authorization", "Cookie", "X-Forwarded-Method"],
    "maxBodySize": 1048576,
    "maxResponseBodySize": 65536,
    "tls": { "ca": "/etc/deployer/auth-ca.pem" }
  }
}
```

**Requirements:** ≥3.0 (`maxResponseBodySize` ≥3.6); `egress: 'mesh'|'any'` matching
the address; `secret` when mTLS material is mounted; stateless.

**Security**

- Fail-closed depends on the auth service: a 2xx grants, anything else is returned to
  the client. An unreachable auth service yields 500, so the route fails closed, but
  the error page is Traefik's, not the backend's.
- The copied response headers are the identity contract. Whitelist them; never copy
  `*` or a regex that matches `X-Forwarded-*`. A backend that trusts
  `X-User-Id` while also being reachable directly on the mesh is bypassable.
- `insecureSkipVerify` and a missing `ca` make the auth channel MITM-able.
- `preserveLocationHeader: false` prefixes the auth service's `Location`, which is what
  keeps a login redirect on the public origin. Turning it on can leak an internal
  hostname.
- `forwardBody: true` breaks streaming and buffers the body in the ingress;
  `maxBodySize` is the only bound. Defaults must be finite in this product, unlike
  Traefik's `-1`.

---

### 3.12 `errors` — phase 1

```ts
type ErrorsConfig = {
    status: string[]                       // default []; "500", "502", "505-599", "404,418"
    statusRewrites?: Record<string, number> // "418": 404, "502-504": 500
    service: string                        // required; a service in the same document
    query?: string                         // default ""; "/{status}.html"
    errorRequestHeaders?: string[]         // default undefined = forward ALL headers
}
```

**Validation**

- `service` is a Traefik service name, not a URL (`^[a-z0-9][a-z0-9-]*$`), and it must
  exist in the compiled document; the resolver runs after services are collected.
- The referenced service's own route must not include this `errors` middleware
  (infinite loop); the compiler checks the route graph, not just the string.
- Each `status` entry matches `^\d{3}(-\d{3})?(,\d{3}(-\d{3})?)*$`, ranges ascending,
  codes 100–599.
- `statusRewrites` keys follow the same grammar; values 100–599; a rewrite target that
  is itself in `status` is a warning (the page is requested for the rewritten code).
- `query` starts with `/` (it is appended to the service URL); `{status}` is required
  unless the service returns one page for every code.
- `errorRequestHeaders` is required on the public lane. Its default forwards
  `Authorization`, `Cookie` and every other header to the error service.

**Render**

```json
{
  "errors": {
    "status": ["500-599"],
    "statusRewrites": { "502": 503 },
    "service": "platform-error-pages-svc",
    "query": "/{status}.html",
    "errorRequestHeaders": []
  }
}
```

**Requirements:** ≥3.0; stateless; needs a service reference; no TLS, no egress.

**Security**

- The default forwards auth material to the error service. Always set
  `errorRequestHeaders` to `[]` or a whitelist; an error page service in another trust
  domain must never see session cookies.
- An error page that is itself behind the same `errors` middleware loops; so does a
  service whose health check fails while the circuit is open.
- Error pages can disclose stack traces or internal hosts; the service is a platform
  asset, not an operator-supplied URL.

---

### 3.13 `cors` — phase 2

`cors` is not a Traefik key. It is a registry preset that renders the CORS subset of
`headers`. Shipping it separately keeps the form honest ("origins, methods, headers")
while the renderer emits one `headers` object.

```ts
type CorsConfig = {
    allowOrigins: string[]                 // required, min 1
    allowMethods?: HttpMethod[]            // default ["GET","POST","PUT","DELETE","OPTIONS"]
    allowHeaders?: string[]                // default ["Content-Type","Authorization"]
    exposeHeaders?: string[]               // default []
    allowCredentials?: boolean             // default false
    maxAge?: number                        // int >= 0, seconds
    allowOriginRegex?: string[]            // Go regexp, default []
    addVaryHeader?: boolean                // default true
}
```

**Validation**

- `allowCredentials: true` with `"*"` in `allowOrigins` or `allowOriginRegex` is
  refused.
- `allowOrigins` entries are absolute origins (`scheme://host[:port]`) or `"*"`.
- When a `headers` kind is already in the chain, the compiler merges the CORS keys
  into that object and refuses conflicting values (`addVaryHeader`, duplicate
  `accessControlAllowOriginList`).
- Preflight is answered by Traefik, so a CORS middleware on a route also changes
  `OPTIONS` behaviour; routes with an explicit `OPTIONS` backend method matcher warn.

**Render** (merged into `headers`)

```json
{
  "headers": {
    "accessControlAllowOriginList": ["https://app.example.com"],
    "accessControlAllowMethods": ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    "accessControlAllowHeaders": ["Content-Type", "Authorization"],
    "accessControlMaxAge": 600,
    "accessControlAllowCredentials": true,
    "addVaryHeader": true
  }
}
```

**Requirements:** ≥3.0; stateless.

**Security:** a wildcard origin with credentials is a browser-side data leak; the
registry refuses it. Origins are matched exactly, so a missing scheme silently never
matches. Regex origins are Go regexp and are not anchored by Traefik; anchor them.

---

### 3.14 `grpcWeb` — phase 2

```ts
type GrpcWebConfig = {
    allowOrigins: string[]                 // default [] — no origin allowed unless set
}
```

**Validation**

- At least one `allowOrigins` entry; `"*"` allowed only when the route's chain has an
  auth kind (otherwise the gRPC service is open to any web origin).
- The target service protocol must be `h2c` or `https`/HTTP2. A plain HTTP/1.1
  backend is refused: Traefik cannot translate gRPC-Web to HTTP/1.1.
- No `buffering` in the same chain (it buffers the stream) and no `compress`
  (`application/grpc` is never compressed).
- One per chain.

**Render**

```json
{ "grpcWeb": { "allowOrigins": ["https://console.example.com"] } }
```

**Requirements:** ≥3.0; backend must speak HTTP/2 (h2c or TLS); stateless.

**Security:** gRPC-Web exposes the service to browser origins; `"*"` plus a
cookie-authenticated backend is a CSRF surface. Prefer an explicit origin list and an
auth kind in phase 1. The middleware does not terminate TLS; the lane must.

---

### 3.15 `buffering` — phase 3

```ts
type BufferingConfig = {
    maxRequestBodyBytes?: number           // default 0 = unlimited
    memRequestBodyBytes?: number           // default 1048576
    maxResponseBodyBytes?: number          // default 0 = unlimited
    memResponseBodyBytes?: number          // default 1048576
    retryExpression?: string               // default ""
}
```

**Validation**

- `memRequestBodyBytes <= maxRequestBodyBytes` when `max > 0`; same for the response
  pair. (Traefik accepts a larger memory threshold; it is a dead setting and a
  symptom of a copy-paste.)
- All sizes are integers `>= 0`.
- `retryExpression` parses the buffering grammar: `Attempts()`,
  `ResponseCode()`, `IsNetworkError()`, combined with `&&` / `||`, at least one
  function, parentheses balanced.
- At most one `buffering` per chain.
- Routes whose backend is `text/event-stream`, gRPC or a large upload are a warning:
  buffering defeats streaming and the memory limit becomes the real body limit.

**Render**

```json
{
  "buffering": {
    "maxRequestBodyBytes": 10485760,
    "memRequestBodyBytes": 1048576,
    "maxResponseBodyBytes": 10485760,
    "memResponseBodyBytes": 1048576,
    "retryExpression": "IsNetworkError() && Attempts() < 3"
  }
}
```

**Requirements:** ≥3.0; stateless but needs writable temp space in the ingress task
for the disk-spill path; per-task memory.

**Security:** `maxRequestBodyBytes: 0` means unlimited and spills to disk. On a public
route that is a disk-exhaustion vector; require a finite `maxRequestBodyBytes` for
`visibility: 'public'`. Buffering + `retry` replays a buffered body, which is the only
safe way to retry a non-idempotent method — but it still replays it.

---

### 3.16 `rateLimit` — phase 3

```ts
type RateLimitConfig = {
    average: number                        // required by product, int >= 1 (0 disables in Traefik)
    burst: number                          // required, int >= 1 and >= average
    period?: string                        // default "1s"; /^\d+(ms|s|m|h)$/
    sourceCriterion?: {
        ipStrategy?: {
            depth?: number                 // int >= 0
            excludedIPs?: string[]         // default []
            ipv6Subnet?: number            // 1..128
        }
        requestHeaderName?: string
        requestHost?: boolean
    }
    redis?: {                              // 3.5, OSS; makes the limit cluster-wide
        endpoints: string[]                // default ["localhost:6379"]
        username?: string
        password?: string                  // secret
        db?: number                        // default 0
        poolSize?: number
        minIdleConns?: number
        maxActiveConns?: number
        readTimeout?: string               // default "3s"
        writeTimeout?: string              // default "3s"
        dialTimeout?: string               // default "5s"
        tls?: {
            ca?: string
            cert?: string                  // cert and key both or neither
            key?: string
            insecureSkipVerify?: boolean   // refused when true
        }
    }
}
```

**Validation**

- `average >= 1`; `burst >= 1`; `burst >= average` (product rule; Traefik accepts a
  lower burst and rates down silently).
- `period` matches `/^\d+(ms|s|m|h)$/` and is `> 0`.
- `sourceCriterion` has **at most one** of `ipStrategy` / `requestHeaderName` /
  `requestHost`. Setting two is a Traefik error; validate before publish.
- `ipStrategy` has the `forwardedHeaders.trustedIPs` requirement from §3.8.
- `ipv6Subnet` 1–128; `depth >= 0`.
- `redis.endpoints` non-empty host:port list; `redis.password` requires
  `facts.secretsAvailable` and is redacted; `redis.tls.cert`/`key` both or neither;
  `insecureSkipVerify: true` refused; `facts.canDial(endpoint)` for the first endpoint.
- `redis` with `ipStrategy` is allowed; the bucket key is the criterion either way.

**Render**

```json
{
  "rateLimit": {
    "average": 100,
    "burst": 200,
    "period": "1s",
    "sourceCriterion": { "requestHeaderName": "X-Api-Key" }
  }
}
```

Cluster-wide variant:

```json
{
  "rateLimit": {
    "average": 100,
    "burst": 200,
    "period": "1s",
    "redis": {
      "endpoints": ["redis:6379"],
      "db": 0,
      "tls": { "ca": "/etc/deployer/redis-ca.pem" }
    }
  }
}
```

**Requirements:** ≥3.0; `redis` requires ≥3.5 and a reachable Redis; without `redis`
the limit is per ingress task (`perTaskState: true`), so an N-node ingress allows
N × average — a warning, not a refusal, per doc 22 §3.2. With `redis`, the limit is
cluster-wide only if every task points at the same Redis DB.

**Security**

- In-memory limits are a per-node speed bump, not a global quota. On a multi-node
  ingress with a tunnel/edge load balancer, the effective rate is N × configured.
- A client-supplied `X-Api-Key`/`X-Forwarded-For` used as the criterion is spoofable
  unless a trusted hop overwrites it; prefer `requestHost` for coarse protection and
  a signed identity header for per-tenant limits.
- Redis credentials in the dynamic document are world-readable to every ingress task
  and to the compiled-config endpoint; redact and prefer a mounted secret file when
  the secret store lands.
- Do not rate-limit `/health` or `/internal/*` behind the platform's own probes.

---

### 3.17 `inFlightReq` — phase 3

```ts
type InFlightReqConfig = {
    amount: number                         // required, int >= 1 (Traefik default 0 = unlimited)
    sourceCriterion?: {
        ipStrategy?: {
            depth?: number
            excludedIPs?: string[]
            ipv6Subnet?: number            // 1..128
        }
        requestHeaderName?: string
        requestHost?: boolean
    }
}
```

**Validation**

- `amount >= 1`.
- At most one `sourceCriterion` strategy; when absent, Traefik groups by
  `requestHost` (not by client IP — the opposite of `rateLimit`'s default).
- `ipStrategy` requires trusted forwarded headers (§3.8).
- `ipv6Subnet` 1–128.

**Render**

```json
{
  "inFlightReq": {
    "amount": 50,
    "sourceCriterion": { "ipStrategy": { "depth": 1 } }
  }
}
```

**Requirements:** ≥3.0; stateless but per-task counters, so N tasks allow N × amount;
no Redis option.

**Security:** without `ipStrategy` all clients on a host share one cap, which is a
cheap global backpressure but also an easy self-DoS: one slow client can hold slots.
Per-IP grouping is only as trustworthy as the client-IP source. The middleware
returns 429, so the error pages/retry kinds must not retry it.

---

### 3.18 `retry` — phase 4

```ts
type RetryConfig = {
    attempts: number                       // required, int >= 1 (total attempts, first included)
    initialInterval?: string               // default "0s"; Go duration
}
```

**Validation**

- `attempts >= 1`; `attempts: 1` means "one try, no retry" (Traefik loops
  `i < attempts`), so the form must say so.
- Cap `attempts <= 10` (amplification guard).
- `initialInterval` parses as a Go duration; the maximum interval is twice
  `initialInterval`, so a large value multiplies the timeout budget.
- `retry` with `POST`/`PUT`/`PATCH` **without** `buffering` is a warning requiring an
  acknowledgement (doc 22 §4.3); with buffering it is accepted.
- A route that already has `circuitBreaker` is a warning if both are phase 4: retry
  can mask the failures the breaker counts.

**Render**

```json
{ "retry": { "attempts": 4, "initialInterval": "100ms" } }
```

**Requirements:** ≥3.0; stateless; per-request memory for buffered replay.

**Security:** Traefik retries only when the server does not answer (network error),
not on a 5xx. Do not describe it as 5xx retry. Non-idempotent replay needs buffering
and an explicit acknowledgement; a retry storm can double backend load exactly when
the backend is unhealthy.

---

### 3.19 `circuitBreaker` — phase 4

```ts
type CircuitBreakerConfig = {
    expression: string                     // required by product (empty disables in Traefik)
    checkPeriod?: string                   // default "100ms"
    fallbackDuration?: string              // default "10s"
    recoveryDuration?: string              // default "10s"
    responseCode?: number                  // 100..599, default 503 (3.3)
}
```

**Validation**

- `expression` non-empty and parses the v3.6 grammar:
  `NetworkErrorRatio()`, `ResponseCodeRatio(from,to,dividedByFrom,dividedByTo)`,
  `LatencyAtQuantileMS(q)`; operators `> >= < <= == !=`, combinators `&& ||`.
  There is **no `RequestCount()`** in v3.6; doc 22 §3.1 names it and must be corrected.
- `NetworkErrorRatio()` / `ResponseCodeRatio()` compared against a value in `[0,1]`.
- `LatencyAtQuantileMS` quantile is a float with a trailing `.0` in the docs' form
  (`50.0`) and in `[0,100]`.
- `checkPeriod`, `fallbackDuration`, `recoveryDuration` parse as Go durations and are
  `> 0`; `fallbackDuration` and `recoveryDuration` are `>= checkPeriod` (warning).
- `responseCode` 100–599 and not 2xx (a 2xx fallback is a silent success with no
  backend).

**Render**

```json
{
  "circuitBreaker": {
    "expression": "NetworkErrorRatio() > 0.30 || ResponseCodeRatio(500, 600, 0, 600) > 0.25",
    "checkPeriod": "100ms",
    "fallbackDuration": "10s",
    "recoveryDuration": "10s",
    "responseCode": 503
  }
}
```

**Requirements:** ≥3.0 (`responseCode` present since 3.3); state is per router
instance, so two routers sharing one backend have independent breakers
(`per-router`); no secret, no egress.

**Security:** a breaker is not a WAF and not a rate limit; it only reacts after the
fact. `responseCode: 200` would make an outage look healthy — refuse. With
`fallbackDuration: 0` Traefik immediately retries the open circuit; require `> 0`.
Per-router state means the platform's own console route and a tenant route can
disagree about the same backend.

---

### 3.20 `compress` — phase 5

```ts
type CompressConfig = {
    excludedContentTypes?: string[]        // default []
    includedContentTypes?: string[]        // default []
    defaultEncoding?: '' | 'gzip' | 'br' | 'zstd'  // default ""
    encodings?: ('gzip' | 'br' | 'zstd')[] // default ["gzip","br","zstd"]
    minResponseBodyBytes?: number          // default 1024
}
```

**Validation**

- `excludedContentTypes` and `includedContentTypes` are mutually exclusive.
- Entries are exact MIME types (`text/html`, `application/json`), not globs; `*` and
  `text/*` are refused because Traefik compares them literally and they would never
  match.
- `encodings` has at least one entry; `defaultEncoding` is empty or present in
  `encodings`.
- `minResponseBodyBytes >= 0`.
- One `compress` per chain, and it must be the last entry (phase 5); a later phase
  entry is a warning.
- `text/event-stream` in neither list with `compress` enabled is a warning: compressing
  SSE breaks streaming unless the client handles it; usually add it to
  `excludedContentTypes`.

**Render**

```json
{
  "compress": {
    "excludedContentTypes": ["text/event-stream", "application/grpc"],
    "encodings": ["zstd", "br", "gzip"],
    "minResponseBodyBytes": 1024
  }
}
```

**Requirements:** ≥3.0 (Brotli/Zstd in 3.x); stateless; CPU cost per task.

**Security:** compression + reflected secrets + attacker-controlled input is BREACH.
Do not compress authenticated HTML that echoes a CSRF token or a session value, and
do not compress responses that mix secrets with user input. `application/grpc` is
never compressed by Traefik anyway, but listing it documents intent. Compression also
makes response size a side channel; `minResponseBodyBytes` does not fix that.

---

### 3.21 `chain` — structural

```ts
type ChainConfig = {
    middlewares: string[]                  // required, min 1; rendered middleware names
}
```

**Validation**

- Every referenced name exists in the compiled document; a missing reference makes
  Traefik drop the router, so the compiler refuses before publish.
- No self-reference, no cycle, no nested `chain` (the compiler inlines; doc 22 §4.3).
- No duplicate definition; order is the chain entry order, not alphabetical.
- Same provider namespace (all names are local; `@file`/`@internal` references are
  refused because the platform owns the namespace).
- Empty chain is refused, not rendered as `{ chain: { middlewares: [] } }`: Traefik
  builds an empty chain silently, which is a no-op that looks like enforcement.

**Render**

```json
{
  "chain": {
    "middlewares": [
      "mw-1a2b3c4d-ipAllowList",
      "mw-5e6f7a8b-basicAuth",
      "mw-9c0d1e2f-rateLimit",
      "mw-3a4b5c6d-compress"
    ]
  }
}
```

**Requirements:** ≥3.0; stateless.

**Security:** the chain is the enforcement boundary. A chain that resolves to fewer
entries than the operator sees is a security regression, so the renderer reports the
resolved list and the compiler refuses partial resolution (doc 22 §4.1). Never
publish a chain whose auth entry failed capability validation by dropping the entry.

---

### 3.22 `weighted` — service, structural

```ts
type WeightedConfig = {
    services: { name: string; weight: number }[]   // required, min 1 for a service, min 2 for a split
    // sticky?: { cookie: { name?, secure?, httpOnly?, sameSite? } }  // deferred
    // healthCheck?: {}                                              // deferred
}
```

**Validation**

- `services.length >= 2` for the `trafficSplit` use; a single child is a plain
  `loadBalancer` and is refused as a split.
- Each `weight` is an integer `0..1000`; `sum(weights) > 0`.
- Names resolve to services in the same document (the stable and canary
  `loadBalancer` entries the compiler emits from the deployment targets).
- No self-reference; the weighted service is not referenced by another weighted
  service (no nesting).
- Split percentages are route state: the compiler writes `weight` from the rollout,
  not from the kind's base config.
- `healthCheck` on the weighted service requires every child to have a health check;
  the registry defers it until the deployment model exposes per-target checks.

**Render** (at `http.services.<name>`)

```json
{
  "weighted": {
    "services": [
      { "name": "svc-shop-stable", "weight": 90 },
      { "name": "svc-shop-canary", "weight": 10 }
    ]
  }
}
```

The full document then needs the two children:

```json
{
  "http": {
    "services": {
      "svc-shop": {
        "weighted": {
          "services": [
            { "name": "svc-shop-stable", "weight": 90 },
            { "name": "svc-shop-canary", "weight": 10 }
          ]
        }
      },
      "svc-shop-stable": { "loadBalancer": { "servers": [{ "url": "http://shop-stable:8080" }] } },
      "svc-shop-canary": { "loadBalancer": { "servers": [{ "url": "http://shop-canary:8080" }] } }
    }
  }
}
```

**Requirements:** ≥3.0; supported by the file provider (verified) and by the HTTP
provider, which serves the same dynamic structure; needs ≥2 backend services; no swarm
mode requirement, no TLS requirement, stateless.

**Security:** both colours share the router's chain (doc 22 §5.4), which is the point
of a canary. A canary is not a security boundary: a canary with a different auth
policy must be a second route with a header matcher, not a weight. `weight: 0` keeps a
backend deployed and warm but receives no traffic; it still appears in the document.
Weights are visible in the published config.

---

## 4. Kinds to add beyond the 19

Doc 22 §3.1 lists `digestAuth` and `cors` but the "19" count excludes them; both are
required for parity with `middleware.interfaces.ts` and the auth/CORS rules in doc 22
§4.3. `grpcWeb` is required for a gRPC backend behind the browser. These ship in the
same registry version:

| id | Why it ships |
| --- | --- |
| `digestAuth` | already declared in `middleware.interfaces.ts`; the auth-coexistence rule needs it |
| `cors` | already declared; renders `headers` and is the only way to express preflight policy |
| `grpcWeb` | the product exposes gRPC services; v3.6 supports it natively |

Deferred, with the reason:

| id | Why not now |
| --- | --- |
| `contentType` | Traefik v3 no longer auto-detects `Content-Type`; only backends that omit it need this. Add when a deployment reports a missing content type. |
| `passTLSClientCert` | requires mTLS `clientAuth` at the entrypoint, which the pinned ingress does not configure. Add with the TLS-options work. |
| `stripPrefixRegex` | same semantics as `stripPrefix` with a regex; no product need and a wider blast radius. |
| `mirroring` | shadow traffic is useful for canary validation but is not in the product model; `weighted` covers blue/green. |
| `failover`, `highestRandomWeight` | service-level alternatives to `weighted`; no product need, and `failover` needs health checks on every descendant. |
| `passTLSClientCert`/`contentType`/TCP `ipAllowList`/`inFlightConn` | out of scope: not HTTP middleware kinds. |

---

## 5. Removed and renamed in Traefik v3

Verified against the v3.6 migration details and the v3.6 reference pages.

| Old | Status in v3.6 | Action |
| --- | --- | --- |
| `ipWhiteList` | **renamed** to `ipAllowList`; the old key still works in the 3.6 binary as a deprecated alias (logs `Middleware "…" of type IPWhiteList is deprecated`, builds an `IPWhiteLister`) | registry id is `ipAllowList`; `ipWhiteList` is refused as `UnknownMiddlewareKind` so no new definition uses a removal-path key |
| `stripPrefix.forceSlash` | the v3 migration guide calls it **removed**; the 3.6 binary still decodes and honors it with `ForceSlash option is deprecated` | not in the schema; remove `StripPrefixConfig.forceSlash` and `MiddlewareBuilder.stripPrefixWithSlash` |
| `headers.sslRedirect` | **removed and silently ignored** in 3.6 (no warning) | use `redirectScheme`; the key must not be renderable |
| `headers.sslTemporaryRedirect` | **removed and silently ignored** | use `redirectScheme.permanent: false` |
| `headers.sslHost` | **removed and silently ignored** | no replacement; host is the router matcher |
| `headers.sslForceHost` | **removed and silently ignored** | no replacement |
| `headers.featurePolicy` | **removed and silently ignored** | use `permissionsPolicy` |
| `forwardAuth.tls.caOptional` | deprecated in 3.6 (`tls.CAOptional option is deprecated` warning) and removed per the migration guide | remove from `ForwardAuthConfig`; cert/key presence decides |
| `HostHeader` matcher | **removed** | `Host` (router, not middleware) |
| `Headers` / `HeadersRegexp` matchers | **renamed** | `Header` / `HeaderRegexp` |
| `PathPrefix` regex and `{id}` placeholders | **removed** | `PathRegexp` |

A probe against the local `traefik:v3.6` binary with all four legacy keys attached to
one router confirms the split: `ipWhiteList` returned 403 for a non-allowed client
(functional, with a deprecation warning), `forceSlash` and `tls.caOptional` logged
warnings and were accepted, and `headers.sslRedirect` produced no redirect (502 from
an unreachable backend), i.e. it is inert. `ipWhiteList` being functional today does
not make it shippable: it is the key the next major removes, and two spellings of the
same allow-list in one product is the defect doc 22 §1 already names.


Still valid in 3.6 and present in the repo interface: `headers.publicKey` (HPKP),
`headers.forceSTSHeader`, `headers.allowedHosts`, `headers.hostsProxyHeaders`,
`headers.sslProxyHeaders`, `headers.isDevelopment`. Being valid is not a reason to
expose them; §3.1 refuses or warns on each.

---

## 6. Kinds that must NOT be exposed

| Kind | Why |
| --- | --- |
| `apiKey`, `hmac`, `jwt`, `ldap`, `oidc`, `oauth2-token-introspection`, `oauth2-client-credentials`, `opa`, `waf` | Traefik Hub only; not in the OSS image. The v3.6 overview marks each with the Hub badge. |
| `distributedRateLimit` | Traefik Hub only. Do not confuse it with `rateLimit.redis`, which is OSS since 3.5 and present in the pin. |
| any plugin middleware | plugin names (`<plugin>@<provider>`) exist only with `experimental.plugins` and a downloaded module; the registry's key allow-list (`kinds/traefik-v3.6.keys.ts`) must not include them. |
| `ipWhiteList` | deprecated alias in 3.6 (functional, logs a warning, removed next major); a definition that stores it must be refused/reported, never rendered as `ipWhiteList`. |
| TCP `ipAllowList`, `inFlightConn` | TCP middleware; the dynamic document is HTTP-only (doc 22 scope). |
| `mirroring`, `failover`, `highestRandomWeight` | valid services, no product need; exposing them without the health-check model would publish broken configs. |

The allow-list for extension kinds is therefore the set of keys in this catalog
(§3) plus the deferred OSS kinds (§4), and nothing else. Registration of an unknown
key fails at `register()`, not at publish.

---

## 7. Repo debt the registry must remove

These are concrete contradictions between the current code and the pinned runtime.
They are not optional cleanups: each one publishes a key Traefik ignores or drops.

| File | Debt | Effect at 3.6.10 |
| --- | --- | --- |
| `traefik/interfaces/middleware.interfaces.ts` | `HttpMiddlewareConfig.ipWhiteList`, `TcpMiddlewareConfig.ipWhiteList`, `IPWhiteListConfig` | a deprecated alias: it still works in 3.6 but logs a warning and is removed next major; two spellings of one control |
| same | `StripPrefixConfig.forceSlash` | documented removed; 3.6 still honors it with a deprecation warning |
| same | `HeadersConfig.sslRedirect`, `sslTemporaryRedirect`, `sslHost`, `featurePolicy` | removed and silently ignored (no warning) |
| same | missing `contentSecurityPolicyReportOnly`; `customBrowserXSSValue` exists but the library never renders it | incomplete form |
| same | `ForwardAuthConfig.tls.caOptional` | deprecated in 3.6, accepted with a warning; removal path |
| same | `RateLimitConfig`/`InFlightReqConfig`/`IPWhiteListConfig` lack `ipv6Subnet`, `rejectStatusCode`, `redis` | cannot express features the pinned runtime supports |
| same | no `errors`, `grpcWeb`, `passTLSClientCert`, `contentType`, `stripPrefixRegex` types | registry needs its own schemas (fine), but the legacy union lies about completeness |
| `middleware-builder.ts` | `ipWhiteList()` emits `ipWhiteList` | the one authoring method an operator can call for IP filtering produces the deprecated spelling |
| `middleware-builder.ts` | `stripPrefixWithSlash()` sets `forceSlash` | deprecated key |
| `traefik-middleware-library.service.ts` | `getStripPrefix` forwards `forceSlash` | deprecated key |
| same | `getHeaders` allow-list omits `customFrameOptionsValue`, `customBrowserXSSValue`, `accessControlAllowOriginListRegex`, `contentSecurityPolicyReportOnly`, `allowedHosts` | valid fields silently dropped by the preset |
| same | `getForwardAuth` forwards `tls.caOptional` through `ForwardAuthConfig` | deprecated key |
| `traefik-middleware-library.service.ts` | `getApiChain`/`getWebAppChain`/`getAdminChain` embed order | replaced by chains, per doc 22 P4 |
| `lane-traefik-config.ts` | `http.services` value type is `{ loadBalancer: { servers } }` only | `weighted` cannot be rendered without widening the type |
| `traefik-ingress-config.service.ts` | inline `stripPrefix`/`redirectRegex` maps | stay as legacy input until P0/P1; the registry renderer must produce the same bytes |

The migration map in doc 22 P1 (`ratelimit → rateLimit`, `auth → basicAuth`,
`compression → compress`, `headers → headers`, `redirect → redirectScheme`,
`custom → refuse`) is the only bridge; `custom` rows are reported, not guessed.

---

## 8. Renderer test matrix

The renderer is pure. Every pair below is a golden test: `render(config, ctx)` returns
exactly the JSON shown (defaults omitted). The envelope is always

```json
{ "attach": "middleware", "key": "<traefikKey>", "value": { /* kind object */ } }
```

and the name is `mw-<definitionId first 8>-<kind>` (doc 22 §6). `weighted` returns
`attach: "service"`.

### 8.1 Positive pairs

| # | kind | input config | expected `value` |
| --- | --- | --- | --- |
| 1 | `headers` | `{ stsSeconds: 31536000, stsIncludeSubdomains: true, contentTypeNosniff: true }` | `{"headers":{"stsSeconds":31536000,"stsIncludeSubdomains":true,"contentTypeNosniff":true}}` |
| 2 | `headers` | `{ customRequestHeaders: { "X-Env": "prod", "X-Debug": "" } }` | `{"headers":{"customRequestHeaders":{"X-Env":"prod","X-Debug":""}}}` |
| 3 | `headers` | `{ accessControlAllowOriginList: ["https://a.example"], accessControlAllowCredentials: true, accessControlMaxAge: 600, addVaryHeader: true }` | `{"headers":{"accessControlAllowOriginList":["https://a.example"],"accessControlAllowCredentials":true,"accessControlMaxAge":600,"addVaryHeader":true}}` |
| 4 | `cors` | `{ allowOrigins: ["https://a.example"], maxAge: 600 }` | `{"headers":{"accessControlAllowOriginList":["https://a.example"],"accessControlAllowMethods":["GET","POST","PUT","DELETE","OPTIONS"],"accessControlAllowHeaders":["Content-Type","Authorization"],"accessControlMaxAge":600,"addVaryHeader":true}}` |
| 5 | `redirectScheme` | `{ scheme: "https" }` | `{"redirectScheme":{"scheme":"https","permanent":true}}` |
| 6 | `redirectScheme` | `{ scheme: "https", permanent: false }` | `{"redirectScheme":{"scheme":"https","permanent":false}}` |
| 7 | `redirectRegex` | `{ regex: "^http://a/(.*)", replacement: "https://a/${1}", permanent: true }` | `{"redirectRegex":{"regex":"^http://a/(.*)","replacement":"https://a/${1}","permanent":true}}` |
| 8 | `stripPrefix` | `{ prefixes: ["/api"] }` | `{"stripPrefix":{"prefixes":["/api"]}}` |
| 9 | `addPrefix` | `{ prefix: "/v1" }` | `{"addPrefix":{"prefix":"/v1"}}` |
| 10 | `replacePath` | `{ path: "/healthz" }` | `{"replacePath":{"path":"/healthz"}}` |
| 11 | `replacePathRegex` | `{ regex: "^/old/(.*)", replacement: "/new/${1}" }` | `{"replacePathRegex":{"regex":"^/old/(.*)","replacement":"/new/${1}"}}` |
| 12 | `compress` | `{}` | `{"compress":{}}` |
| 13 | `compress` | `{ excludedContentTypes: ["text/event-stream"], minResponseBodyBytes: 2048 }` | `{"compress":{"excludedContentTypes":["text/event-stream"],"minResponseBodyBytes":2048}}` |
| 14 | `compress` | `{ encodings: ["br","gzip"], defaultEncoding: "br" }` | `{"compress":{"encodings":["br","gzip"],"defaultEncoding":"br"}}` |
| 15 | `buffering` | `{ maxRequestBodyBytes: 10485760, memRequestBodyBytes: 1048576 }` | `{"buffering":{"maxRequestBodyBytes":10485760,"memRequestBodyBytes":1048576}}` |
| 16 | `buffering` | `{ retryExpression: "IsNetworkError() && Attempts() < 3" }` | `{"buffering":{"retryExpression":"IsNetworkError() && Attempts() < 3"}}` |
| 17 | `rateLimit` | `{ average: 100, burst: 200 }` | `{"rateLimit":{"average":100,"burst":200}}` |
| 18 | `rateLimit` | `{ average: 100, burst: 200, period: "1m", sourceCriterion: { ipStrategy: { depth: 1 } } }` | `{"rateLimit":{"average":100,"burst":200,"period":"1m","sourceCriterion":{"ipStrategy":{"depth":1}}}}` |
| 19 | `rateLimit` | `{ average: 100, burst: 200, redis: { endpoints: ["redis:6379"] } }` | `{"rateLimit":{"average":100,"burst":200,"redis":{"endpoints":["redis:6379"]}}}` |
| 20 | `inFlightReq` | `{ amount: 50 }` | `{"inFlightReq":{"amount":50}}` |
| 21 | `inFlightReq` | `{ amount: 50, sourceCriterion: { requestHeaderName: "X-Tenant" } }` | `{"inFlightReq":{"amount":50,"sourceCriterion":{"requestHeaderName":"X-Tenant"}}}` |
| 22 | `retry` | `{ attempts: 4, initialInterval: "100ms" }` | `{"retry":{"attempts":4,"initialInterval":"100ms"}}` |
| 23 | `circuitBreaker` | `{ expression: "NetworkErrorRatio() > 0.30" }` | `{"circuitBreaker":{"expression":"NetworkErrorRatio() > 0.30"}}` |
| 24 | `circuitBreaker` | `{ expression: "LatencyAtQuantileMS(50.0) > 100", responseCode: 503 }` | `{"circuitBreaker":{"expression":"LatencyAtQuantileMS(50.0) > 100","responseCode":503}}` |
| 25 | `ipAllowList` | `{ sourceRange: ["10.0.0.0/8"] }` | `{"ipAllowList":{"sourceRange":["10.0.0.0/8"]}}` |
| 26 | `ipAllowList` | `{ sourceRange: ["10.0.0.0/8"], ipStrategy: { ipv6Subnet: 64 }, rejectStatusCode: 404 }` | `{"ipAllowList":{"sourceRange":["10.0.0.0/8"],"ipStrategy":{"ipv6Subnet":64},"rejectStatusCode":404}}` |
| 27 | `basicAuth` | `{ users: ["ops:$2y$10$hash"], realm: "deployer", removeHeader: true }` | `{"basicAuth":{"users":["ops:$2y$10$hash"],"realm":"deployer","removeHeader":true}}` |
| 28 | `digestAuth` | `{ users: ["ops:deployer:5f4d"], realm: "deployer", removeHeader: true }` | `{"digestAuth":{"users":["ops:deployer:5f4d"],"realm":"deployer","removeHeader":true}}` |
| 29 | `forwardAuth` | `{ address: "http://auth:9000/verify" }` | `{"forwardAuth":{"address":"http://auth:9000/verify","trustForwardHeader":false}}` |
| 30 | `forwardAuth` | `{ address: "https://auth/verify", authResponseHeaders: ["X-User-Id"], maxBodySize: 1048576, maxResponseBodySize: 65536 }` | `{"forwardAuth":{"address":"https://auth/verify","trustForwardHeader":false,"authResponseHeaders":["X-User-Id"],"maxBodySize":1048576,"maxResponseBodySize":65536}}` |
| 31 | `errors` | `{ status: ["500-599"], service: "err-svc", query: "/{status}.html", errorRequestHeaders: [] }` | `{"errors":{"status":["500-599"],"service":"err-svc","query":"/{status}.html","errorRequestHeaders":[]}}` |
| 32 | `chain` | `{ middlewares: ["mw-auth-basicAuth","mw-limit-rateLimit"] }` | `{"chain":{"middlewares":["mw-auth-basicAuth","mw-limit-rateLimit"]}}` |
| 33 | `weighted` | `{ services: [{ name: "shop-stable", weight: 90 }, { name: "shop-canary", weight: 10 }] }` | `{"weighted":{"services":[{"name":"shop-stable","weight":90},{"name":"shop-canary","weight":10}]}}` |
| 34 | `grpcWeb` | `{ allowOrigins: ["https://console.example"] }` | `{"grpcWeb":{"allowOrigins":["https://console.example"]}}` |

### 8.2 Negative pairs (must return a typed issue, not JSON)

| # | kind | input | expected code / message |
| --- | --- | --- | --- |
| N1 | any | `{}` for a kind with a required field | `MiddlewareContractInvalid` naming the field |
| N2 | `ipWhiteList` | `{ sourceRange: ["10.0.0.0/8"] }` | `UnknownMiddlewareKind`: deprecated alias, refused by product policy |
| N3 | `stripPrefix` | `{ prefixes: ["/api"], forceSlash: true }` | `MiddlewareContractInvalid: forceSlash was removed in Traefik v3` |
| N4 | `headers` | `{ sslRedirect: true }` | `MiddlewareContractInvalid: removed in Traefik v3; use redirectScheme` |
| N5 | `headers` | `{ frameDeny: true, customFrameOptionsValue: "SAMEORIGIN" }` | exclusive-fields error |
| N6 | `headers` | `{ stsSeconds: 31536000 }` with `facts.tls === 'none'` | `MiddlewareUnsupported: HSTS needs HTTPS` |
| N7 | `headers` | `{ accessControlAllowCredentials: true, accessControlAllowOriginList: ["*"] }` | CORS credentials + wildcard refused |
| N8 | `headers` | `{ customRequestHeaders: { Host: "evil" } }` | header-spoofing error |
| N9 | `redirectScheme` | `{ scheme: "https" }` with `facts.tls === 'none'` | `MiddlewareUnsupported` |
| N10 | `redirectScheme` | `{ scheme: "https" }` with `facts.tls === 'acme'` | `MiddlewareUnsupported: entrypoint already redirects` |
| N11 | `redirectRegex` | `{ regex: "(", replacement: "https://a/" }` | Go regexp error |
| N12 | `rateLimit` | `{ average: 0, burst: 1 }` | `average >= 1` |
| N13 | `rateLimit` | `{ average: 100, burst: 50 }` | `burst >= average` |
| N14 | `rateLimit` | `{ average: 1, burst: 1, sourceCriterion: { requestHost: true, requestHeaderName: "X" } }` | one criterion only |
| N15 | `inFlightReq` | `{ amount: 0 }` | `amount >= 1` |
| N16 | `retry` | `{ attempts: 0 }` | `attempts >= 1` |
| N17 | `retry` | `{ attempts: 4 }` on `POST` without `buffering` | warning requiring acknowledgement |
| N18 | `circuitBreaker` | `{ expression: "RequestCount() > 10" }` | unknown function (not in v3.6) |
| N19 | `circuitBreaker` | `{ expression: "NetworkErrorRatio() > 1.5" }` | ratio outside `[0,1]` |
| N20 | `ipAllowList` | `{ sourceRange: ["10.0.0.0/33"] }` | invalid CIDR |
| N21 | `ipAllowList` | `{ sourceRange: ["10.0.0.0/8"], ipStrategy: { depth: 1 } }` with no trusted-proxy fact | `MiddlewareUnsupported: client IP is not trustworthy` |
| N22 | `basicAuth` | `{ users: [], usersFile: "/x" }` | exactly one source |
| N23 | `basicAuth` | `{ users: ["ops:plaintext"] }` | not an htpasswd hash |
| N24 | `basicAuth` + `forwardAuth` in one chain | — | `CHAIN_ORDER_INVALID: one auth kind` |
| N25 | `forwardAuth` | `{ address: "auth:9000/verify" }` | not an absolute URL |
| N26 | `forwardAuth` | `{ address: "http://auth/verify", tls: { insecureSkipVerify: true } }` | refused |
| N27 | `forwardAuth` | `{ address: "http://auth/verify", forwardBody: true, maxBodySize: -1 }` | unbounded body refused |
| N28 | `forwardAuth` | `{ address: "http://auth/verify", trustForwardHeader: true }` on public | refused |
| N29 | `errors` | `{ status: ["5xx"], service: "err-svc" }` | invalid status grammar |
| N30 | `errors` | `{ status: ["500-599"], service: "https://err" }` | service is a name, not a URL |
| N31 | `errors` | service route re-enters the same middleware | loop refused |
| N32 | `weighted` | `{ services: [{ name: "a", weight: 100 }] }` | split needs ≥2 children |
| N33 | `weighted` | `{ services: [{ name: "a", weight: 0 }, { name: "b", weight: 0 }] }` | sum must be > 0 |
| N34 | `grpcWeb` | backend protocol `http` | `MiddlewareUnsupported: gRPC needs h2c/HTTP2` |
| N35 | `compress` | `{ excludedContentTypes: ["*"] }` | glob refused |
| N36 | `buffering` | `{ maxRequestBodyBytes: 1024, memRequestBodyBytes: 4096 }` | `mem <= max` |
| N37 | `chain` | `{ middlewares: [] }` | empty chain refused |
| N38 | `chain` | references a missing middleware | unresolved reference refused |
| N39 | any | `kindVersion` with no schema | `MiddlewareVersionUnsupported` |

### 8.3 Round-trip and publish tests

1. **Every-kind chain.** A chain containing every OSS kind in phase order compiles to
   one document; `TraefikConfigBuilder.load(stringify(document))` succeeds and a
   structural re-export is byte-identical (fixture: `kinds-every.json`). This is the
   test that catches a key Traefik silently drops.
2. **Lane goldens.** One fixture per lane (`local`, `private`, `public`,
   `public-tls`) with `headers`, `rateLimit`, `chain`, and one route; snapshot the YAML
   `buildLaneTraefikConfig` emits. Extends
   `lane-traefik-config.golden.spec.ts` (doc 22 §12).
3. **Weighted document.** A route with `trafficSplit` renders the weighted service and
   both children; the router's `service` names the weighted service; both colours share
   the same `middlewares` array.
4. **Capability refusals.** Table-driven: `tls: 'none'` refuses HSTS and `https`
   redirect; `tls: 'acme'` refuses a second scheme redirect; `clientIp: 'tunnel'`
   refuses `ipStrategy`; `ingressTasks: 3` warns on `rateLimit`/`inFlightReq`;
   `secretsAvailable: false` refuses `basicAuth.secretRef` and `rateLimit.redis`;
   `traefikVersion: '3.5'` refuses `ipAllowList.rejectStatusCode` and
   `forwardAuth.maxResponseBodySize`; `traefikVersion: '3.4'` also refuses the Redis
   rate limit.
5. **No silent drop.** A chain with one unknown kind publishes nothing and
   `GET /internal/ingress/traefik-config` still returns the previous document
   (doc 22 §12, publish/rollback).
6. **Redaction.** `GET /ingress/compiled` and the snapshot serializer replace
   `basicAuth.users`, `digestAuth.users`, `forwardAuth.tls.key` and
   `rateLimit.redis.password` with a marker; the renderer's output still contains the
   real value for the writer.

---

## 9. Open decisions this catalog forces

| # | Decision | Why it blocks |
| --- | --- | --- |
| K1 | `CapabilityFacts` needs `clientIp: 'direct' \| 'trusted-proxy' \| 'tunnel'` and `forwardedHeadersTrusted: boolean` | `ipAllowList`/`rateLimit`/`inFlightReq` cannot be validated, and on a Cloudflare tunnel they are ineffective without it |
| K2 | `Requirements` needs `serviceRef?: boolean` and `streaming?: boolean` | `errors` and `grpcWeb`/`buffering` cannot express their refusals |
| K3 | `weighted` requires widening `LaneTraefikConfig.http.services` | otherwise the renderer returns a value the publisher's type cannot carry |
| K4 | `rateLimit.redis` is OSS since 3.5; is the global Redis shared by every ingress task? | determines whether `perTaskState` is a warning or a solved problem |
| K5 | Do snapshots store secret material? | if yes, `ingress_config_snapshots.content` is a secret column and the rollback path must redact on read |
| K6 | Is `errors` allowed to reference only generated platform services, or operator services too? | a tenant error service is a trusted-input problem and a loop risk |

Corrections to doc 22 that follow from the pinned docs and a probe of the pinned
image: `ipWhiteList` is a deprecated alias that still functions in 3.6 (not an inert
key), so the registry refuses it because it is the removal path, not because Traefik
ignores it; `circuitBreaker` has no `RequestCount()`; `stripPrefix.forceSlash` is still
honored by 3.6 with a warning even though the migration guide calls it removed;
`headers` no longer has `sslRedirect`/`sslHost`/`sslTemporaryRedirect`/`sslForceHost`/
`featurePolicy` and silently ignores them; `forwardAuth` no longer has
`tls.caOptional` (3.6 still accepts it with a warning); and `weighted` is supported by
the file/HTTP providers, not only Kubernetes.
