# 22d — Middleware kind editors: field contracts and the generic renderer

> **Status:** target contract for the config step in `22b-middleware-ux.md` §2.2 and §2.6.
> It specifies one editor descriptor per kind, the exact `config` each kind's API accepts,
> the Traefik keys those fields render to, the chain-entry override policy, and the
> request/response effect the explain panel must show.
> **Implements:** `22a-middleware-kind-catalog.md` (the fields and refusals),
> `22-network-middleware.md` §3 and §10, `22c-middleware-implementation.md` §2.
> **Scope:** the 13 kinds the dashboard must render as real forms: `headers`, `rateLimit`,
> `inFlightReq`, `retry`, `stripPrefix`, `redirectScheme`, `compress`, `ipAllowList`,
> `basicAuth`, `forwardAuth`, `digestAuth`, `cors`, `grpcWeb`.
> **Rule:** where this document and `22a` disagree on a field name, `22a` wins. Where they
> disagree on a refusal, `22a` §8.2 wins. No kind is ever a bare type selector: selecting a
> kind must always produce at least one section with at least one field, a summary sentence,
> and a request transformation.

---

## 1. The editing contract in one page

### 1.1 What "editor" means here

A kind editor is **data**, not a component. The API serves a `KindEditorDescriptor` (§4);
the dashboard has one renderer that walks it. The descriptor carries field metadata,
visibility conditions, validation rules, and the mapping to Traefik keys. It never carries
a form component, and it never carries a validation function: functions stay server-side so
that the preview, the save, the compile and the browser cannot disagree.

Three consumers read the same descriptor:

| Consumer | Reads | Never does |
| --- | --- | --- |
| config form (step 2 of the add sheet) | `sections`, `fields`, `rules` | compute availability or validity |
| chain entry row | `summary(config)` (server-computed) | format the config itself |
| explain panel / request test | `explain(config, sample)` (server-computed) | simulate the middleware in the browser |

### 1.2 Controls

One vocabulary, thirteen value controls plus one structural control. A control is chosen
because the wire shape demands it, not for visual variety.

| Control | Renders | Wire shape it edits | Example field |
| --- | --- | --- | --- |
| `text` | single-line input | string | `forwardAuth.address` |
| `textarea` | multi-line input | long string | `headers.contentSecurityPolicy` |
| `number` | integer input | integer | `inFlightReq.amount` |
| `quantity` | integer + fixed unit suffix | integer, unit implied by the key | `headers.stsSeconds` (s), `compress.minResponseBodyBytes` (B) |
| `duration` | input + allowed unit set (`ms`, `s`, `m`, `h`) | Traefik duration string | `rateLimit.period` |
| `switch` | on/off | boolean | `headers.frameDeny` |
| `select` | one of a fixed list | enum / literal union | `redirectScheme.scheme` |
| `multiselect` | checkbox list | array of enum values | `compress.encodings` |
| `tags` | chip input, one value per chip | `string[]` | `ipAllowList.sourceRange` |
| `map` | two-column key/value rows | `Record<string, string>` | `headers.customResponseHeaders` |
| `secret` | write-only input, never populated on read | string | `forwardAuth.tls.key` |
| `rows` | repeating row group | `string[]` of encoded lines | `basicAuth.users` |
| `disclosure` | collapsed section of the above | nested object | `forwardAuth.tls` |
| `discriminator` | radio/segmented control over **real** key groups | chooses which of several real keys is present | `cors` include-vs-exclude, `basicAuth` source, `sourceCriterion` |

`discriminator` is not a value control. Its rule is the hard constraint that keeps the
editor honest: **the descriptor may not introduce a key the API would reject.** A synthetic
`mode: 'header'` field cannot be posted, so the discriminator instead selects which real
Traefik keys exist and removes the others. `sourceCriterion` is therefore edited as "group
by: request host / header / client IP", emitting exactly one of `requestHost`,
`requestHeaderName` or `ipStrategy`.

### 1.3 Units

Units are never free text. They are part of the field metadata so a bare `1000` cannot be
read three ways.

| Unit token | Meaning | Fields |
| --- | --- | --- |
| `s` | seconds | `headers.stsSeconds`, `headers.accessControlMaxAge`, `circuitBreaker` durations (deferred) |
| `ms` | milliseconds | `retry.initialInterval` (duration control, not unit) |
| `B` | bytes, binary | `compress.minResponseBodyBytes`, `forwardAuth.maxBodySize`, `forwardAuth.maxResponseBodySize` |
| `req` | requests | `rateLimit.average`, `rateLimit.burst`, `inFlightReq.amount` |
| `hops` | trusted proxy hops | `ipStrategy.depth` |
| `bits` | IPv6 prefix length | `ipStrategy.ipv6Subnet` |
| `port` | TCP port, decimal string | `redirectScheme.port` |
| `path` | absolute URL path | `stripPrefix.prefixes` |
| `header` | RFC 7230 header name | `headerField`, `requestHeaderName` |
| `—` | no unit | switches, selects, maps |

### 1.4 Visibility vocabulary (`availableWhen`)

Conditions are evaluated server-side from `CapabilityFacts` (22c §4.5) plus the chain and
route being edited. The browser receives the evaluated booleans and the reason; it does not
evaluate conditions.

| Symbol used in the tables | Condition | Fact source |
| --- | --- | --- |
| `tlsPresent` | `facts.tls !== 'none'` | `EdgeProviderRegistry.ingressPlan(lanes).tls` |
| `tlsAcme` | `facts.tls === 'acme'` | same |
| `tlsEdge` | `facts.tls === 'edge'` | same |
| `clientIpTrusted` | `facts.clientIp === 'trusted-proxy'` | 22a K1 |
| `multiTask` | `facts.ingressTasks > 1` | supervisor replica count |
| `canDial` | `facts.canDial(address)` | ingress network reachability |
| `edgeForwardsProto` | the edge overwrites `X-Forwarded-Proto` with the original scheme | edge provider capability |
| `secretStore` | `facts.secretsAvailable` | secret-store connection |
| `traefik36` | `semver(facts.traefikVersion) >= 3.6` | `DEPLOYER_TRAEFIK_IMAGE` |
| `hasAuth` | chain contains `basicAuth`, `digestAuth` or `forwardAuth` | resolved chain |
| `hasBuffering` | chain contains `buffering` | resolved chain |
| `hasCors` | chain contains `cors` | resolved chain |
| `hasHeaders` | chain contains `headers` | resolved chain |
| `hasCompress` | chain contains `compress` | resolved chain |
| `routeSchemeRedirect` | the route's `redirects` contains a `scheme` rule | route |
| `bodyMethod` | route matcher includes `POST`, `PUT` or `PATCH` | route matcher |
| `publicRoute` | route `visibility === 'public'` | route |

A hidden field is not a disabled field. Hide when the key is meaningless (for example
`stsPreload` without `stsSeconds`); disable with a sentence when the key is meaningful but
the stack cannot honour it (for example `ipStrategy` on a tunnel). A disabled control keeps
its value visible, so the operator can see what is being ignored.

### 1.5 Severity and message ownership

`problem` blocks save; `warning` requires an acknowledgement bound to the preview hash;
`notice` is informational (22b §4.1). Every message below is the exact string the API
returns in `middlewareIssueSchema.message`. The browser prints it verbatim; it has no
fallback wording of its own.

### 1.6 The API contract each kind shares

```ts
POST /ingress/middlewares
{
    name: 'storefront-headers',
    kind: 'headers',
    kindVersion: 1,
    scope: { kind: 'service', serviceId: '…' },
    config: { /* exactly the keys in the kind's field table */ },
    enabled: true
}
```

- `config` is a **strict object**. A key that is not in the descriptor is
  `MIDDLEWARE_CONTRACT_INVALID` 422, `path` = the extra key. This is the same rule as
  "do not silently drop unknown keys" (22b §2.6), enforced on the wire so a hand-written
  client cannot bypass the form.
- Defaults in the tables are **render defaults**, not stored values: leaving a field empty
  stores nothing, and the renderer supplies the default. The form shows the default as a
  placeholder and marks the field as "default" until edited. The two exceptions are the
  product-required `rateLimit.average` and `rateLimit.burst`, which must be stored.
- `PATCH` may change `config` but never `kind` (22c §2.3). A kind change is create + delete.
- Secret values are write-only. A read returns the redaction marker, never the value
  (22b §5.2). The editor shows "saved, unchanged" with a replace action.
- `kindVersion` must have a schema in the registry. An unknown version is
  `MIDDLEWARE_VERSION_UNSUPPORTED` and renders as the read-only unsupported row (22b §7),
  not as a raw JSON editor.

---

## 2. Kind editors

Phase-ordered, because the phase grouping is what the kind picker shows (22b §2.2).

| # | Kind | Traefik key | Attach | Phase | Mounts | Definition scopes | State |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2.1 | `stripPrefix` | `stripPrefix` | middleware | 0 | chain | global, group, service | stateless |
| 2.2 | `redirectScheme` | `redirectScheme` | middleware | 0 | **route** | — | stateless |
| 2.3 | `ipAllowList` | `ipAllowList` | middleware | 1 | chain | global, group, service | stateless |
| 2.4 | `basicAuth` | `basicAuth` | middleware | 1 | chain | global, group, service | stateless |
| 2.5 | `digestAuth` | `digestAuth` | middleware | 1 | chain | global, group, service | stateless |
| 2.6 | `forwardAuth` | `forwardAuth` | middleware | 1 | chain | global, group, service | stateless |
| 2.7 | `headers` | `headers` | middleware | 2 | chain | global, group, service | stateless |
| 2.8 | `cors` | `headers` (CORS subset) | middleware | 2 | chain | global, group, service | stateless |
| 2.9 | `grpcWeb` | `grpcWeb` | middleware | 2 | chain | **service** | stateless |
| 2.10 | `rateLimit` | `rateLimit` | middleware | 3 | chain | global, group, service | per task; cluster-wide with `redis` |
| 2.11 | `inFlightReq` | `inFlightReq` | middleware | 3 | chain | global, group, service | per task |
| 2.12 | `retry` | `retry` | middleware | 4 | chain | global, group, service | stateless |
| 2.13 | `compress` | `compress` | middleware | 5 | chain | global, group, service | stateless |

Each subsection has the same shape: identity, fields, visibility, validation, mapping,
explain, scope, acceptance. `Override` in the mapping table uses three values:
`chain` (a chain entry may override it), `value` (only a per-`envKind` value row may), and
`none` (definition-only; secret or structural). That column **is** the field's `override`
value in the descriptor; there is no second override list to keep in sync.

---

### 2.1 `stripPrefix` — phase 0, middleware

| | |
| --- | --- |
| Traefik key | `stripPrefix` |
| Wire shape | `{ prefixes: string[] }` |
| State / secret / egress | none / no / no |
| Product rule | one `stripPrefix` per chain (22a §3.4) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `prefixes` | tags | Path prefixes | Each prefix is removed from the start of the path. `X-Forwarded-Prefix` is set to the stripped value. | — | yes | `/api` | path |

**Deliberately absent.** `forceSlash` is removed in Traefik v3. The key must not appear and
must be refused: `MIDDLEWARE_CONTRACT_INVALID: forceSlash was removed in Traefik v3.` The
current registry still accepts it (§6, G13).

**Visibility.** None. The field is always shown; the kind has no conditional key.

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| prefix present | problem | `Add at least one prefix to strip.` |
| leading slash | problem | `Each prefix must start with '/'.` |
| no traversal | problem | `A prefix cannot contain '..'.` |
| no query or fragment | problem | `A prefix cannot contain a query or a fragment.` |
| no trailing slash | problem | `Remove the trailing '/' from '<prefix>'.` |
| matcher carries the prefix | warning | `The route matcher does not include <prefix>, so this prefix never matches. Strip only a prefix the route carries.` |
| one per chain | problem | `Only one stripPrefix entry can be in a chain.` |
| cancel with addPrefix | problem | `stripPrefix and addPrefix use the same string, so they cancel each other.` |
| reserved path | problem | `A platform host cannot strip a reserved path (<path>).` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `prefixes` | `stripPrefix.prefixes` | `chain` (array replaces) | rewrites the upstream path; sets `X-Forwarded-Prefix` |

```json
{ "stripPrefix": { "prefixes": ["/api"] } }
```

The route keeps its matcher `/api`; the backend receives `/orders`. The backend's own
path-based authorization sees the stripped path, which is why the catalog requires this
kind to sit behind `ipAllowList`/auth, never instead of them.

**Explain.** Summary: `strips /api from the path`. Transformation:

```
GET https://shop.example.com/api/orders
  → backend GET /orders
    X-Forwarded-Prefix: /api
```

**Scope.** Shareable at all three scopes, but the honest default is **service**: the prefix
is a contract between the route matcher and the backend. A global definition is allowed
when the platform owns one base path (`/api` for every service); each route that does not
carry it gets the warning above, so sharing cannot silently mis-strip.

**Acceptance**

- unit: `render({ prefixes: ['/api'] })` equals `{"stripPrefix":{"prefixes":["/api"]}}` (22a §8.1 #8); `prefixes: []` and `forceSlash: true` each return the documented issue (N3, and `prefixes` min 1).
- browser: `qa/cases/network.mjs` case `NET-K-stripPrefix` — add the kind, enter `/v1`, assert the preview shows `GET /v1/orders → /orders`; then switch the route matcher to `/v2` and assert the warning names `/v1`.

---

### 2.2 `redirectScheme` — phase 0, route mount only

| | |
| --- | --- |
| Traefik key | `redirectScheme` |
| Wire shape | `{ scheme: 'http' } \| { scheme: 'https', permanent?: boolean, port?: string }` |
| Mount | the route's `redirects` field, prepended ahead of every chain entry (22 §2.4) |
| Product rule | never both a route redirect and a chain entry (22a §3.2) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `scheme` | select (`https`, `http`) | Redirect to | `http` is disabled when any TLS lane exists: it is a downgrade. | `https` | yes | — | — |
| `port` | text | Port | Decimal string. Empty keeps the request's port. | `""` | no | `443` | port |
| `permanent` | switch | Permanent | On sends `301`; off sends `302`. Product default is on; Traefik's is off. | on | no | — | — |

**Visibility**

| Field | `availableWhen` | When false |
| --- | --- | --- |
| `scheme: https` option | `tlsPresent` | option disabled: `This needs HTTPS, and no lane serves HTTPS.` |
| whole kind | `!tlsAcme` | unavailable: `The entrypoint already redirects HTTP to HTTPS; a router redirect here would loop.` |
| whole kind | `!(tlsEdge && !facts.edgeForwardsProto)` | unavailable: `The edge terminates TLS, so the ingress sees HTTP. Redirecting again loops unless the edge forwards X-Forwarded-Proto.` |
| `scheme: http` option | `!tlsPresent` | option disabled: `Redirecting to http downgrades TLS; the edge already terminates https.` |
| chain mount | `!routeSchemeRedirect` | mount disabled: the route already redirects; edit it there. |

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| https without TLS | problem | `This needs HTTPS, and no lane serves HTTPS.` |
| double redirect | problem | `The route already redirects to HTTPS. Keep the route redirect and remove this entry.` |
| port numeric | problem | `Port must be a decimal string, for example 443.` |
| port range | problem | `Port must be between 1 and 65535.` |
| http downgrade | problem | `Redirecting to http downgrades TLS; the edge already terminates https.` |
| acme loop | problem | `The entrypoint already redirects HTTP to HTTPS; a router redirect here would loop.` |
| edge without forwarded scheme | problem | `The edge terminates TLS, so the ingress sees HTTP. Redirecting again loops unless the edge forwards X-Forwarded-Proto.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `scheme` | `redirectScheme.scheme` | `value` | answers with `301`/`302` before the backend |
| `port` | `redirectScheme.port` | `value` | `Location` carries the port |
| `permanent` | `redirectScheme.permanent` | `value` | `301` vs `302` |

```json
{ "redirectScheme": { "scheme": "https", "permanent": true } }
```

Render fact: these middlewares emit `301` when `permanent` is true and `302` otherwise.
`307`/`308` are not emitted by `redirectScheme`/`redirectRegex`; the explain panel must not
claim them.

**Explain.** Summary: `redirects HTTP to HTTPS before the chain`. Transformation:

```
GET http://shop.example.com/v1/orders
  → 301 Moved Permanently
    Location: https://shop.example.com/v1/orders
```

The backend, `headers`, `compress` and every chain entry are bypassed: this is a router
decision, which is exactly why it is not a chain entry.

**Scope.** **Route only.** No definition scope, no chain mount. Reason: a redirect's matcher
is the route's matcher, and inside a chain it could run after `stripPrefix`, producing a
`Location` that no longer matches the route. The kind is still modelled (and the descriptor
is still served) so an imported legacy `redirect` middleware row can be represented; it is
rendered into `route.redirects`, never into a chain.

**Acceptance**

- unit: `render({ scheme: 'https' })` equals `{"redirectScheme":{"scheme":"https","permanent":true}}` (22a §8.1 #5); `facts.tls: 'none'` returns the HTTPS message (N9); `facts.tls: 'acme'` returns the loop message (N10); a route with a scheme redirect plus a chain entry returns the double-redirect problem.
- browser: `NET-K-redirectScheme` — the kind is absent from the chain picker; the route inspector's Redirects section offers HTTPS and the preview shows the `301` with the same path.

---

### 2.3 `ipAllowList` — phase 1, middleware

| | |
| --- | --- |
| Traefik key | `ipAllowList` |
| Wire shape | `{ sourceRange: string[], ipStrategy?: { depth?: number, excludedIPs?: string[], ipv6Subnet?: number }, rejectStatusCode?: number }` |
| State | stateless |
| Product rules | CIDRs normalize; `ipStrategy` requires a trusted client-IP fact; `ipWhiteList` is not a kind (22a §3.8) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `sourceRange` | tags | Allowed sources | IPv4/IPv6 address or CIDR. A bare address is stored as `/32` or `/128`. | — | yes | `10.0.0.0/8` | — |
| `ipStrategy.depth` | number | Trusted proxy depth | Number of trusted hops to read in `X-Forwarded-For`. | `0` | no | `1` | hops |
| `ipStrategy.excludedIPs` | tags | Excluded addresses | Ignored by Traefik when `depth` is set. | `[]` | no | `10.0.0.1` | — |
| `ipStrategy.ipv6Subnet` | number | IPv6 subnet | Prefix length used when an IPv6 client is matched. | — | no | `64` | bits |
| `rejectStatusCode` | number | Rejection status | `403` is honest; `404` hides; `5xx` looks like a backend failure. | `403` | no | `403` | HTTP |

**Visibility**

| Field / section | `availableWhen` | When false |
| --- | --- | --- |
| `ipStrategy` section | `clientIpTrusted` | disabled: `The ingress cannot trust a client-supplied address here. Configure forwarded headers at the edge first.` |
| `ipStrategy.excludedIPs` | `depth` empty or `0` | hidden/short-circuited: `Traefik ignores excludedIPs when depth is set; use one.` |
| `ipStrategy.ipv6Subnet` | `clientIpTrusted` and an IPv6 range exists | hidden |
| `rejectStatusCode` | always, in the advanced section | — |

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| CIDR parses | problem | `Use an IPv4 or IPv6 address or CIDR.` |
| non-empty | problem | `An empty allow-list makes Traefik drop the router; add at least one range.` |
| depth vs excluded | problem | `Traefik ignores excludedIPs when depth is set; use one.` |
| ipv6 range | problem | `The IPv6 subnet must be between 1 and 128.` |
| trusted client IP | problem | `The ingress cannot trust a client-supplied address here. Configure forwarded headers at the edge first.` |
| tunnel lane | warning | `The public lane is carried by a tunnel. The ingress sees the connector's address, so this list will match the tunnel, not your users.` |
| 5xx status | problem | `A 5xx rejection looks like a backend failure and triggers retries. Use 403 or 404.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `sourceRange` | `ipAllowList.sourceRange` | `chain` (array replaces) | rejects a non-matching client before auth |
| `ipStrategy.*` | `ipAllowList.ipStrategy` | `none` | changes which address is read |
| `rejectStatusCode` | `ipAllowList.rejectStatusCode` | `chain` | status of the rejection |

```json
{
  "ipAllowList": {
    "sourceRange": ["10.0.0.0/8", "192.168.0.0/16", "2001:db8::/32"],
    "ipStrategy": { "depth": 1, "ipv6Subnet": 64 },
    "rejectStatusCode": 403
  }
}
```

**Explain.** Summary: `allows 10.0.0.0/8 and 192.168.0.0/16; everyone else gets 403 before authentication`. Transformation:

```
GET https://shop.example.com/v1/orders   from 203.0.113.9
  → 403 Forbidden (no backend request)

GET https://shop.example.com/v1/orders   from 10.1.2.3
  → continues to headers → rateLimit → backend
```

**Scope.** Shareable at all three scopes, and **global is the intended baseline** for a
deny-by-default stack: it is phase 1, stateless, and an enforced root definition cannot be
removed below. The catch is coverage, not scope: a route that does not carry the chain is
allow-all, so the impact report must list those routes (22 §4.1). Service scope is correct
when the allow-list is a service-specific partner list.

**Acceptance**

- unit: `render({ sourceRange: ['10.0.0.0/8'], ipStrategy: { ipv6Subnet: 64 }, rejectStatusCode: 404 })` equals 22a §8.1 #26; `10.0.0.0/33` returns the CIDR message (N20); `ipStrategy` without the trusted fact returns the refusal (N21); `depth` + `excludedIPs` returns the conflict.
- browser: `NET-K-ipAllowList` — add a CIDR, assert the summary chips; on a tunnel lane assert the warning and that the `depth` control is disabled with the trust sentence.

---

### 2.4 `basicAuth` — phase 1, middleware

| | |
| --- | --- |
| Traefik key | `basicAuth` |
| Wire shape | `{ users: string[] } \| { secretRef: string } \| { usersFile: string }`, plus `realm`, `headerField`, `removeHeader` |
| Secret | yes (22a §3.9) |
| Product rules | one credential source; one auth kind per chain; `removeHeader` defaults true |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| credential source | `discriminator` (`users`, `secretRef`, `usersFile`) | Credential source | Inline users, a connected secret, or a mounted file. | `users` | yes | — | — |
| `users` | rows (`user`, `hash`) | Users | `htpasswd` lines. The hash is never shown again. | `[]` | cond `users` | `ops:$2y$10$…` | — |
| `secretRef` | select (secret) | Secret | Resolved to `users` at render time. | — | cond `secretRef` | — | — |
| `usersFile` | text | Users file | Disabled: the ingress mounts no secret volume yet. | — | cond `usersFile` | `/etc/deployer/users` | path |
| `realm` | text | Realm | Shown in the browser prompt. | `traefik` | no | `deployer` | — |
| `headerField` | text | Inject user header | The authenticated username is written here. | `""` | no | `X-Authenticated-User` | header |
| `removeHeader` | switch | Remove Authorization | Stops the backend from reusing the credential. Product default is on; Traefik's is off. | on | no | — | — |

**Visibility**

| Field | `availableWhen` | When false |
| --- | --- | --- |
| `users` | source is `users` | hidden; the discriminator clears it |
| `secretRef` | source is `secretRef` and `secretStore` | option disabled: `This kind reads a secret. Connect a secret store first.` |
| `usersFile` | never (no secret volume) | disabled: `The ingress mounts no secret volume, so usersFile cannot be read. Use a secret.` |
| kind | `!publicRoute \|\| tlsPresent` | unavailable on a public plain-HTTP route: `Basic credentials are only base64; this public route needs HTTPS.` |
| kind | chain has no other auth kind | problem: one auth kind per chain |

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| one source | problem | `Choose one credential source: inline users, a secret, or a file.` |
| at least one user | problem | `Add at least one user.` |
| htpasswd shape | problem | `Use an htpasswd line: user:$2y$…, user:$apr1$… or user:{SHA}….` |
| weak hash | warning | `This hash is offline-crackable. Prefer bcrypt with cost 10 or more.` |
| realm characters | problem | `The realm cannot contain a double quote, a backslash, CR or LF.` |
| header token | problem | `The header field must be an RFC 7230 token.` |
| secret store | problem | `This kind reads a secret. Connect a secret store first.` |
| one auth kind | problem | `A chain can have one sign-in method. Two would run twice and the second would never see the credentials.` |
| public plain HTTP | problem | `Basic credentials are only base64; this public route needs HTTPS.` |
| `$apr1$`/`$1$`/`{SHA}` | warning | `MD5 and SHA-1 hashes are weak; prefer bcrypt.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `users` | `basicAuth.users` | `none` (secret material) | `401` challenge; on success injects `headerField` and removes `Authorization` |
| `realm` | `basicAuth.realm` | `value` | the prompt string |
| `headerField` | `basicAuth.headerField` | `value` | upstream identity header |
| `removeHeader` | `basicAuth.removeHeader` | `chain` | whether the backend sees `Authorization` |

```json
{
  "basicAuth": {
    "users": ["ops:$2y$10$Q2b7…c0K"],
    "realm": "deployer",
    "headerField": "X-Authenticated-User",
    "removeHeader": true
  }
}
```

Read models replace `users` with the redaction marker; the writer and the renderer keep the
real value.

**Explain.** Summary: `asks for a username and password; passes the username as X-Authenticated-User`. Transformation:

```
GET https://shop.example.com/v1/orders
  → 401 Unauthorized
    WWW-Authenticate: Basic realm="deployer"

GET https://shop.example.com/v1/orders
    Authorization: Basic b3BzOi…
  → backend GET /v1/orders
    X-Authenticated-User: ops
    (Authorization removed)
```

**Scope.** Shareable at all three scopes. Global is the normal choice for one operator
identity across the platform; service scope when a service has its own users. `users` is
never overridable in a chain (a credential copied into ten chains is ten places to leak it);
per-environment values may point `secretRef` at a different store, which is how staging and
production get different credentials without duplicating the definition.

**Acceptance**

- unit: `render({ users: ['ops:$2y$10$hash'], realm: 'deployer', removeHeader: true })` equals 22a §8.1 #27; `{}` or two sources returns the exclusivity message (N22); `ops:plaintext` returns the hash message (N23); `basicAuth` + `forwardAuth` in one chain returns the one-auth-kind problem (N24).
- browser: `NET-K-basicAuth` — pick "inline users", add `ops:hunter2`, assert the inline problem `Use an htpasswd line…`; paste a valid bcrypt line, assert it renders as `ops` with a hidden hash and the summary sentence.

---

### 2.5 `digestAuth` — phase 1, middleware

| | |
| --- | --- |
| Traefik key | `digestAuth` |
| Wire shape | same shape as `basicAuth`, but each `users` entry is `user:realm:hash` (`htdigest`) |
| Secret | yes |
| Product rules | one source, one auth kind, MD5-based (22a §3.10) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| credential source | `discriminator` (`users`, `secretRef`, `usersFile`) | Credential source | Same three options as basic auth. | `users` | yes | — | — |
| `users` | rows (`user`, `realm`, `hash`) | Users | `htdigest` lines: `user:realm:hash`. | `[]` | cond `users` | `ops:deployer:5f4d…` | — |
| `secretRef` | select (secret) | Secret | Resolved to `users` at render time. | — | cond `secretRef` | — | — |
| `usersFile` | text | Users file | Disabled until a secret volume exists. | — | cond `usersFile` | `/etc/deployer/digest` | path |
| `realm` | text | Realm | Must match the realm in the user lines. | `traefik` | no | `deployer` | — |
| `headerField` | text | Inject user header | The authenticated username. | `""` | no | `X-Authenticated-User` | header |
| `removeHeader` | switch | Remove Authorization | Stops credential reuse. | on | no | — | — |

**Visibility.** Same as `basicAuth`. An additional cross-field notice appears when the
`realm` field differs from any realm in the user rows.

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| line shape | problem | `Use an htdigest line: user:realm:hash.` |
| realm agreement | warning | `The realm in the user line does not match the realm field; browsers will not send credentials.` |
| one source | problem | `Choose one credential source: inline users, a secret, or a file.` |
| one auth kind | problem | `A chain can have one sign-in method. Two would run twice and the second would never see the credentials.` |
| weak digest | notice | `Digest auth is MD5-based. Prefer basic auth over TLS, or forwardAuth.` |
| secret store | problem | `This kind reads a secret. Connect a secret store first.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `users` | `digestAuth.users` | `none` | `401` Digest challenge; identity header on success |
| `realm` | `digestAuth.realm` | `value` | challenge realm |
| `headerField` | `digestAuth.headerField` | `value` | upstream identity header |
| `removeHeader` | `digestAuth.removeHeader` | `chain` | strips `Authorization` |

```json
{
  "digestAuth": {
    "users": ["ops:deployer:5f4dcc3b5aa765d61d8327deb882cf99"],
    "realm": "deployer",
    "removeHeader": true
  }
}
```

**Explain.** Summary: `asks for a username and password with a Digest challenge`. Transformation:

```
GET https://shop.example.com/v1/orders
  → 401 Unauthorized
    WWW-Authenticate: Digest realm="deployer", nonce="…", qop="auth"
GET …  Authorization: Digest username="ops", …
  → backend 200, X-Authenticated-User: ops
```

**Scope.** Same as `basicAuth`. A global digest policy is shareable but rarely correct: the
`realm` and the user database are per audience. Service scope is the default.

**Acceptance**

- unit: `render({ users: ['ops:deployer:5f4d'], realm: 'deployer', removeHeader: true })` equals 22a §8.1 #28; `ops:$abc` without a realm segment is refused by the `user:realm:hash` rule; the current `user:hash` regex accepts it and must be tightened (§6, G19).
- browser: `NET-K-digestAuth` — add a user line with two segments, assert the inline problem; add the realm segment and assert the summary `asks for a Digest challenge`.

---

### 2.6 `forwardAuth` — phase 1, middleware

| | |
| --- | --- |
| Traefik key | `forwardAuth` |
| Wire shape | `{ address, trustForwardHeader, authResponseHeaders?, authResponseHeadersRegex?, authRequestHeaders?, addAuthCookiesToResponse?, forwardBody?, maxBodySize?, maxResponseBodySize?, headerField?, preserveLocationHeader?, preserveRequestMethod?, tls? }` |
| Egress | yes: the ingress must dial `address` |
| Secret | when mTLS material is mounted |
| Product rules | `trustForwardHeader` is always emitted; public lane cannot trust it (22a §3.11) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `address` | text | Auth address | Absolute `http`/`https` URL, no credentials, no fragment. | — | yes | `http://auth.internal:9000/verify` | — |
| `trustForwardHeader` | switch | Trust forwarded headers | Always emitted. Off emits `false`; on is refused on the public lane. | off | yes | — | — |
| `authResponseHeaders` | tags | Copy identity headers | Copied from the auth response to the upstream request. | `[]` | no | `X-User-Id` | header |
| `authResponseHeadersRegex` | text | Copy identity headers by regex | Exclusive with the list; anchor it. | `""` | no | `^X-User-` | — |
| `authRequestHeaders` | tags | Forward request headers | Copied to the auth request. | `[]` | no | `Authorization` | header |
| `addAuthCookiesToResponse` | tags | Add auth cookies | Cookies from the auth response added to the client response. | `[]` | no | `session` | — |
| `forwardBody` | switch | Forward the body | Buffers the body; needs a finite `maxBodySize`. | off | no | — | — |
| `maxBodySize` | quantity | Max body | `-1` is refused by the product; default is finite. | `1048576` | no | `1048576` | B |
| `maxResponseBodySize` | quantity | Max response body | Requires Traefik 3.6. | `65536` | no | `65536` | B |
| `headerField` | text | Auth user header | The header the auth service writes the username to. | `""` | no | `X-Forwarded-User` | header |
| `preserveLocationHeader` | switch | Preserve Location | Off rewrites the auth `Location` to the public origin. | off | no | — | — |
| `preserveRequestMethod` | switch | Preserve method | Keeps the original method on the auth request. | off | no | — | — |
| `tls.ca` | text | CA file | Path inside the ingress container. | `""` | no | `/etc/deployer/auth-ca.pem` | path |
| `tls.cert` | text | Client certificate | Both cert and key, or neither. | `""` | no | — | path |
| `tls.key` | secret | Client key | Write-only. | `""` | no | — | path |

**Visibility**

| Field | `availableWhen` | When false |
| --- | --- | --- |
| `authResponseHeaders` | no regex set | hidden; the discriminator selects list or regex |
| `authResponseHeadersRegex` | no list set | hidden |
| `maxBodySize` | `forwardBody` is on, or always in advanced | hint: `Forwarding a body without a limit buffers without bound.` |
| `maxResponseBodySize` | `traefik36` | disabled: `This middleware needs Traefik ≥ 3.6; this stack runs <version>.` |
| `tls.cert` / `tls.key` | mTLS enabled | hidden |
| `tls.key` | `secretStore` | disabled: `This kind reads a secret. Connect a secret store first.` |
| `trustForwardHeader` on | `!publicRoute` | disabled on public: `The public lane cannot trust a client-supplied forwarded header.` |
| kind | `facts.canDial(address)` | problem: `The ingress cannot reach <host> from this lane. Allow the address, or use a reachable auth service.` |

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| absolute URL | problem | `Use an absolute http:// or https:// URL.` |
| no credentials or fragment | problem | `The auth address cannot contain credentials or a fragment.` |
| reachable | problem | `The ingress cannot reach <host> from this lane. Allow the address, or use a reachable auth service.` |
| SSRF | problem | `The auth target cannot be a link-local or metadata address.` |
| cert and key | problem | `Provide both the client certificate and its key, or neither.` |
| insecure skip verify | problem | `insecureSkipVerify disables the TLS check; it is not offered.` |
| trust on public | problem | `The public lane cannot trust a client-supplied forwarded header.` |
| header list vs regex | problem | `Copy identity headers by list or by regex, not both.` |
| body size | problem | `maxBodySize must be -1 or at least 0.` |
| unbounded body | problem | `forwardBody needs a finite maxBodySize.` |
| one auth kind | problem | `A chain can have one sign-in method. Two would run twice and the second would never see the credentials.` |
| identity whitelist | warning | `authResponseHeaders should not match X-Forwarded-*; a backend that trusts them is bypassable.` |

`authResponseHeaders` is not gated on "the auth service returns them": that is a runtime
fact the console cannot know, and a request test does not call the auth service. The field
is always available, with the hint `Only headers the auth service actually returns are
copied.` Pretending to know the auth response would be an invented fact (22b §1.6).

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `address` | `forwardAuth.address` | `value` (per-env auth service) | subrequest before the backend |
| `trustForwardHeader` | `forwardAuth.trustForwardHeader` | `chain` | always present; `true` changes which headers are trusted |
| `authResponseHeaders` | `forwardAuth.authResponseHeaders` | `chain` | request headers to the backend |
| `authRequestHeaders` | `forwardAuth.authRequestHeaders` | `chain` | headers on the auth subrequest |
| `forwardBody`/`maxBodySize` | same keys | `chain` | body copied and bounded |
| `tls.*` | `forwardAuth.tls.*` | `none` | mTLS to the auth service |
| `preserveLocationHeader` | same key | `chain` | whether the auth redirect is rewritten |

```json
{
  "forwardAuth": {
    "address": "http://auth.internal:9000/verify",
    "trustForwardHeader": false,
    "authResponseHeaders": ["X-User-Id", "X-User-Roles"],
    "authRequestHeaders": ["Authorization", "Cookie"],
    "maxBodySize": 1048576,
    "maxResponseBodySize": 65536,
    "tls": { "ca": "/etc/deployer/auth-ca.pem" }
  }
}
```

`trustForwardHeader` is emitted as `false` when off. Omitting it entirely makes Traefik apply
legacy trust behaviour and log a startup warning, so the renderer always writes the key.

**Explain.** Summary: `asks auth.internal:9000/verify; 2xx continues and copies X-User-Id`. Transformation:

```
GET https://shop.example.com/v1/orders   (no session)
  → auth subrequest  GET http://auth.internal:9000/verify
  → auth answers 302 Location: /login
  → client 302 Location: https://shop.example.com/login   (rewritten)

GET … with a valid session
  → auth 200, X-User-Id: 42
  → backend GET /v1/orders, X-User-Id: 42
```

An unreachable auth service yields `500` from Traefik: the route fails closed, with Traefik's
error page, not the backend's.

**Scope.** Shareable at all three scopes; global is the normal single-sign-on shape. The
`address` is the field that varies per environment, so it is a `value` override, not a chain
override: a chain entry override would pin staging to the production auth service. mTLS
material is never overridable (`none`).

**Acceptance**

- unit: `render({ address: 'http://auth:9000/verify' })` equals `{"forwardAuth":{"address":"http://auth:9000/verify","trustForwardHeader":false}}` (22a §8.1 #29); a relative address is refused (N25); `insecureSkipVerify` is refused (N26); `forwardBody` with `maxBodySize: -1` is refused (N27); `trustForwardHeader: true` on public is refused (N28).
- browser: `NET-K-forwardAuth` — enter the address, assert the reachability issue when the host is off the mesh; toggle trust and assert the public-lane refusal; assert the summary names the copied header.

---

### 2.7 `headers` — phase 2, middleware

| | |
| --- | --- |
| Traefik key | `headers` |
| Wire shape | 25 keys; the tables below are the complete accepted set |
| State / secret | none / no |
| Product rules | one `headers` per chain; `cors` merges into it (22a §3.1, §3.13) |

The form is grouped into six sections so it never presents 25 fields at once. All
sections are collapsible; only "Response headers" is open by default.

**Fields**

#### Section A — request headers

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `customRequestHeaders` | map | Request headers to set | An empty value removes the header. `Host` and `X-Forwarded-*` are refused. | `{}` | no | `X-Env: prod` | — |

#### Section B — response headers

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `customResponseHeaders` | map | Response headers to set | An empty value removes the header. | `{}` | no | `X-Powered-By: ` | — |

#### Section C — HSTS

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `stsSeconds` | quantity | HSTS max-age | `0` disables. A wrong preload cannot be undone quickly. | `0` | no | `31536000` | s |
| `stsIncludeSubdomains` | switch | Include subdomains | Applies HSTS to every subdomain of the host. | off | no | — | — |
| `stsPreload` | switch | Preload | A one-way commitment; requires an acknowledgement. | off | no | — | — |

#### Section D — framing and browser protections

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `frameDeny` | switch | Deny framing | Exclusive with `customFrameOptionsValue`. | off | no | — | — |
| `customFrameOptionsValue` | text | Frame options | Exclusive with `frameDeny`. | `""` | no | `SAMEORIGIN` | — |
| `contentTypeNosniff` | switch | `X-Content-Type-Options: nosniff` | Stops MIME sniffing. | off | no | — | — |
| `browserXssFilter` | switch | Legacy XSS filter | Exclusive with `customBrowserXSSValue`. | off | no | — | — |
| `customBrowserXSSValue` | text | Custom XSS value | Exclusive with `browserXssFilter`. | `""` | no | `1; mode=block` | — |
| `contentSecurityPolicy` | textarea | Content-Security-Policy | Full policy string. | `""` | no | `default-src 'self'` | — |
| `contentSecurityPolicyReportOnly` | textarea | CSP report-only | Requires Traefik 3.5. | `""` | no | — | — |
| `referrerPolicy` | select | Referrer-Policy | Standard values, or a custom token. | `""` | no | `strict-origin-when-cross-origin` | — |
| `permissionsPolicy` | text | Permissions-Policy | Replaces the removed `featurePolicy`. | `""` | no | `camera=(), microphone=()` | — |

#### Section E — CORS (advanced)

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `accessControlAllowOriginList` | tags | Allowed origins | Exact origins. `*` with credentials is refused. | `[]` | no | `https://app.example.com` | — |
| `accessControlAllowOriginListRegex` | tags | Allowed origin regexes | Go regexp, not anchored by Traefik. | `[]` | no | `^https://.*\.example\.com$` | — |
| `accessControlAllowMethods` | multiselect | Allowed methods | — | `[]` | no | — | — |
| `accessControlAllowHeaders` | tags | Allowed headers | — | `[]` | no | `Content-Type` | header |
| `accessControlExposeHeaders` | tags | Exposed headers | — | `[]` | no | `X-Request-Id` | header |
| `accessControlAllowCredentials` | switch | Allow credentials | Cannot combine with `*`. | off | no | — | — |
| `accessControlMaxAge` | quantity | Preflight cache | — | `0` | no | `600` | s |
| `addVaryHeader` | switch | Add `Vary` | — | off | no | — | — |

#### Section F — host and proxy trust

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `allowedHosts` | tags | Allowed hosts | Requests with another `Host` get 400. | `[]` | no | `shop.example.com` | — |
| `hostsProxyHeaders` | tags | Host proxy headers | Headers that carry the original host. | `[]` | no | `X-Forwarded-Host` | header |
| `sslProxyHeaders` | map | SSL proxy headers | How the ingress detects HTTPS behind the edge. | `{}` | no | `X-Forwarded-Proto: https` | — |

**Not offered at all.** `forceSTSHeader` (sends HSTS on plain HTTP and hides a missing TLS
lane), `publicKey` (HPKP bricks the site for the pin lifetime), `isDevelopment` (disables
host/SSL/STS checks), and the removed `sslRedirect`, `sslTemporaryRedirect`, `sslHost`,
`sslForceHost`, `featurePolicy` (22a §3.1, §5). Each is refused with
`MIDDLEWARE_CONTRACT_INVALID: <key> is not accepted; <replacement>.`

**Visibility**

| Field / section | `availableWhen` | When false |
| --- | --- | --- |
| Section C (`sts*`) | always; fields gated below | — |
| `stsIncludeSubdomains` | `stsSeconds > 0` | hidden |
| `stsPreload` | `stsSeconds > 0` and `stsIncludeSubdomains` | hidden |
| Section E (CORS) | `!hasCors` | replaced by the note `Provided by the cors entry in this chain.` |
| `accessControlAllowOriginListRegex` | always | a regex that matches every origin cannot be combined with credentials |
| `sslProxyHeaders` | `tlsEdge` | hidden: the ingress sees TLS directly |
| `allowedHosts` | always | — |
| `contentSecurityPolicyReportOnly` | `traefik36` | disabled with the version sentence |

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| HSTS needs TLS | problem | `HSTS needs HTTPS. This stack has no lane that serves TLS. Turn on the public lane, or remove HSTS.` |
| STS preload ack | warning | `Preload is a one-way commitment. A wrong HSTS header cannot be undone quickly.` |
| frame exclusive | problem | `Use frameDeny or customFrameOptionsValue, not both.` |
| XSS exclusive | problem | `Use browserXssFilter or customBrowserXSSValue, not both.` |
| credentials + wildcard | problem | `Allow credentials cannot be combined with a wildcard origin. List the origins.` |
| origin shape | problem | `Use an absolute origin (scheme://host) or "*".` |
| Go regexp | problem | `<pattern> is not a valid Go regular expression.` |
| request header token | problem | `Header names are RFC 7230 tokens; '<name>' is not.` |
| header value control chars | problem | `Header values cannot contain CR, LF or NUL.` |
| `Host` spoof | problem | `'Host' is set by the router; use passHostHeader on the service.` |
| forwarded header spoof | problem | `'<name>' is written by the ingress; a service cannot set it.` |
| HPKP | problem | `publicKey is not offered; a wrong pin bricks the site.` |
| development mode | problem | `isDevelopment disables host and HSTS checks and is refused on the public lane.` |
| one headers per chain | problem | `Only one headers entry can be in a chain.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `customRequestHeaders` | `headers.customRequestHeaders` | `chain` (map merges by key) | upstream request headers |
| `customResponseHeaders` | `headers.customResponseHeaders` | `chain` (map merges) | client response headers |
| `sts*` | `headers.stsSeconds`, `stsIncludeSubdomains`, `stsPreload` | `value` | response header |
| `frameDeny`/`customFrameOptionsValue` | same keys | `chain` | response header |
| `contentSecurityPolicy*` | same keys | `chain` | response header |
| `referrerPolicy`/`permissionsPolicy` | same keys | `chain` | response header |
| `accessControl*`/`addVaryHeader` | same keys | `chain` | CORS response headers and preflight |
| `allowedHosts` | `headers.allowedHosts` | `value` | rejects a mismatched `Host` with 400 |
| `hostsProxyHeaders`/`sslProxyHeaders` | same keys | `none` | edge trust detection |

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

**Explain.** Summary: `HSTS 1y, nosniff, frame deny`. Transformation:

```
GET https://shop.example.com/v1/orders
  → 200 OK
    Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
    X-Content-Type-Options: nosniff
    X-Frame-Options: DENY
    Referrer-Policy: strict-origin-when-cross-origin
```

`customResponseHeaders: {"Server": ""}` is the removal form: the header is deleted, not set
to an empty string.

**Scope.** Shareable at all three scopes and the normal case for a global security baseline.
One caveat drives the editor: because the definition renders once, a route that needs a
different CSP needs a different definition, not an override of the whole map. Map overrides
merge by key, so a chain can add one response header without restating the others; an array
override replaces the whole list, which is why CORS arrays are `value`-level, not
`chain`-level.

**Acceptance**

- unit: 22a §8.1 #1–#3 render exactly; `frameDeny` + `customFrameOptionsValue` refused (N5); `stsSeconds` with `tls: 'none'` refused (N6); credentials + `*` refused (N7); `customRequestHeaders.Host` refused (N8); `sslRedirect` refused (N4).
- browser: `NET-K-headers` — set `stsSeconds` 31536000, assert the preload acknowledgement appears; try `Host: evil` in the request map and assert the named problem; add a `cors` entry to the chain and assert Section E is replaced by the merge note.

---

### 2.8 `cors` — phase 2, renders `headers`

| | |
| --- | --- |
| Traefik key | none: the renderer emits the CORS subset of `headers` |
| Wire shape | `{ allowOrigins: string[], allowMethods?: HttpMethod[], allowHeaders?: string[], exposeHeaders?: string[], allowCredentials?: boolean, maxAge?: number, allowOriginRegex?: string[], addVaryHeader?: boolean }` |
| Product rules | credentials + wildcard refused; merges into an existing `headers` entry; preflight is answered by Traefik |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `allowOrigins` | tags | Allowed origins | Absolute origins; `*` is allowed only without credentials. | — | yes | `https://app.example.com` | — |
| `allowOriginRegex` | tags | Allowed origin regexes | Go regexp; anchor them. | `[]` | no | `^https://.*\.example\.com$` | — |
| `allowMethods` | multiselect | Allowed methods | Emitted even when defaulted. | `GET, POST, PUT, DELETE, OPTIONS` | no | — | — |
| `allowHeaders` | tags | Allowed request headers | Emitted even when defaulted. | `Content-Type, Authorization` | no | `X-Request-Id` | header |
| `exposeHeaders` | tags | Exposed response headers | — | `[]` | no | `X-Total-Count` | header |
| `allowCredentials` | switch | Allow credentials | Cannot combine with `*`. | off | no | — | — |
| `maxAge` | quantity | Preflight cache | — | `0` | no | `600` | s |
| `addVaryHeader` | switch | Add `Vary` | — | on | no | — | — |

**Visibility**

| Field | `availableWhen` | When false |
| --- | --- | --- |
| `allowOriginRegex` | `!allowOrigins.includes('*')` | hidden; a wildcard plus a regex has no second meaning |
| `exposeHeaders` | `allowOrigins` non-empty | hidden |
| `maxAge` | `allowMethods` non-empty | hidden: no preflight to cache |
| whole kind | `!hasHeaders` or the headers entry sets no CORS keys | problem: `This chain already sets CORS through a headers entry; edit it there.` (shown when both set CORS) |

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| origins present | problem | `Add at least one origin, or "*".` |
| credentials + wildcard | problem | `Allow credentials cannot be combined with a wildcard origin. List the origins.` |
| origin shape | problem | `Use an absolute origin (scheme://host) or "*".` |
| Go regexp | problem | `<pattern> is not a valid Go regular expression.` |
| regex not anchored | warning | `Traefik does not anchor origin regexes; anchor with ^ and $.` |
| merge conflict | problem | `This chain already sets CORS through a headers entry; edit it there.` |
| OPTIONS matcher | warning | `CORS answers preflight, so this route's explicit OPTIONS matcher will rarely be reached.` |
| one per chain | problem | `Only one CORS entry can be in a chain.` |

**Mapping**

| Editor key | Traefik `headers` key | Override | Route effect |
| --- | --- | --- | --- |
| `allowOrigins` | `accessControlAllowOriginList` | `chain` (array replaces) | `Access-Control-Allow-Origin` on the response and preflight |
| `allowOriginRegex` | `accessControlAllowOriginListRegex` | `chain` | same, pattern match |
| `allowMethods` | `accessControlAllowMethods` | `chain` | preflight response |
| `allowHeaders` | `accessControlAllowHeaders` | `chain` | preflight response |
| `exposeHeaders` | `accessControlExposeHeaders` | `chain` | response |
| `allowCredentials` | `accessControlAllowCredentials` | `chain` | response; refuses `*` |
| `maxAge` | `accessControlMaxAge` | `chain` | preflight cache |
| `addVaryHeader` | `addVaryHeader` | `chain` | `Vary: Origin` |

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

The compiler emits `allowMethods` and `allowHeaders` even when the operator leaves them
empty (22a §8.1 #4): CORS without them is a middleware that never completes a preflight.

**Explain.** Summary: `allows https://app.example.com with credentials, preflight cached 10m`. Transformation:

```
OPTIONS https://shop.example.com/v1/orders
    Origin: https://app.example.com
    Access-Control-Request-Method: POST
  → 204 No Content
    Access-Control-Allow-Origin: https://app.example.com
    Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS
    Access-Control-Allow-Headers: Content-Type, Authorization
    Access-Control-Allow-Credentials: true
    Access-Control-Max-Age: 600
    Vary: Origin
```

**Scope.** Shareable at all three scopes, but one policy per chain: `cors` and `headers` both
render `headers`, so a chain with two CORS sources has two answers to the same preflight.
Service scope is the normal choice because origins belong to a front end; global is valid
for one shared console origin.

**Acceptance**

- unit: `render({ allowOrigins: ['https://a.example'], maxAge: 600 })` equals 22a §8.1 #4, including the defaulted methods and headers; `{ allowCredentials: true, allowOrigins: ['*'] }` returns the wildcard problem (N7 for `headers`); the merge case returns the merge problem.
- browser: `NET-K-cors` — add an origin, assert the defaulted methods/headers appear in the preview `OPTIONS` block; toggle credentials with `*` and assert the problem names `allowOrigins`.

---

### 2.9 `grpcWeb` — phase 2, service scope

| | |
| --- | --- |
| Traefik key | `grpcWeb` |
| Wire shape | `{ allowOrigins: string[] }` |
| Product rules | at least one origin; `*` only when the chain has an auth kind; backend must speak HTTP/2 (22a §3.14) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `allowOrigins` | tags | Allowed origins | Browser origins allowed to call the service. `*` requires a sign-in method in the chain. | — | yes | `https://console.example.com` | — |

**Visibility**

| Field | `availableWhen` | When false |
| --- | --- | --- |
| kind | route target protocol is `h2c` or `https` with HTTP/2 | unavailable: `gRPC needs h2c or HTTP/2; a plain HTTP/1.1 backend cannot be translated.` |
| `allowOrigins: "*"` | `hasAuth` | disabled: `A wildcard gRPC-Web origin without a sign-in method exposes the service to any web page.` |
| kind | `!hasBuffering && !hasCompress` | problem, not hidden: `Buffering breaks the gRPC stream.` / `gRPC responses are not compressed.` |

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| origins present | problem | `Add at least one origin; an empty list allows no browser.` |
| wildcard needs auth | problem | `A wildcard gRPC-Web origin without a sign-in method exposes the service to any web page.` |
| backend protocol | problem | `gRPC needs h2c or HTTP/2; a plain HTTP/1.1 backend cannot be translated.` |
| no buffering | problem | `Buffering breaks the gRPC stream; remove it from this chain.` |
| no compress | problem | `gRPC responses are not compressed; remove compress from this chain.` |
| one per chain | problem | `Only one grpcWeb entry can be in a chain.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `allowOrigins` | `grpcWeb.allowOrigins` | `chain` (array replaces) | translates gRPC-Web on POST; CORS for browser callers |

```json
{ "grpcWeb": { "allowOrigins": ["https://console.example.com"] } }
```

**Explain.** Summary: `accepts gRPC-Web from console.example.com and forwards gRPC`. Transformation:

```
POST https://api.example.com/pkg.Shop/Get
    Content-Type: application/grpc-web+proto
    Origin: https://console.example.com
  → backend POST /pkg.Shop/Get
    Content-Type: application/grpc
    TE: trailers
  → response converted back to application/grpc-web+proto
```

**Scope.** **Service only.** The render is constant, but availability is a property of the
route target's protocol (`h2c` or HTTP/2). A global or group definition could be referenced
by a service whose backend is HTTP/1.1, and the failure would appear only at request time.
A service scope makes the protocol fact local to the object that owns it; the route-level
chain reference still works because a service chain is referenced by that service's routes.
`allowOrigins` may be overridden per chain (a preview host needs its own origin).

**Acceptance**

- unit: `render({ allowOrigins: ['https://console.example'] })` equals 22a §8.1 #34; an HTTP/1.1 target returns the protocol refusal (N34); `['*']` with no auth kind returns the wildcard problem; `buffering` in the chain returns the stream problem.
- browser: `NET-K-grpcWeb` — open the service's chain, confirm `grpcWeb` is offered only when the target is h2c, add the console origin, assert the explain block shows the `application/grpc-web` → `application/grpc` translation.

---

### 2.10 `rateLimit` — phase 3, middleware

| | |
| --- | --- |
| Traefik key | `rateLimit` |
| Wire shape | `{ average, burst, period?, sourceCriterion?, redis? }` |
| State | per task; cluster-wide when `redis` is set (3.5) |
| Product rules | `average >= 1`, `burst >= average`, one criterion (22a §3.16) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `average` | number | Average rate | Requests allowed per period. | — | yes | `100` | req |
| `burst` | number | Burst | Must be at least the average; Traefik silently rate-limits below it. | equals `average` | yes | `200` | req |
| `period` | duration | Period | The window the average applies to. | `1s` | no | `1s` | — |
| `sourceCriterion` | `discriminator` | Group by | Default is the connection's client IP. | remote address | no | — | — |
| `sourceCriterion.requestHeaderName` | text | Header | Bucket key is this header's value. | — | cond header | `X-Api-Key` | header |
| `sourceCriterion.requestHost` | switch | Request host | One bucket per host. | — | cond host | — | — |
| `sourceCriterion.ipStrategy.depth` | number | Trusted proxy depth | Hops read from `X-Forwarded-For`. | `0` | cond client IP | `1` | hops |
| `sourceCriterion.ipStrategy.excludedIPs` | tags | Excluded addresses | Ignored when `depth` is set. | `[]` | cond client IP | `10.0.0.1` | — |
| `sourceCriterion.ipStrategy.ipv6Subnet` | number | IPv6 subnet | — | — | cond client IP | `64` | bits |
| `redis.endpoints` | tags | Redis endpoints | Makes the limit cluster-wide. | `[]` | cond redis | `redis:6379` | — |
| `redis.username` | text | Redis user | ACL user, not the password. | `""` | no | — | — |
| `redis.password` | secret | Redis password | Write-only; redacted on read. | `""` | no | — | — |
| `redis.db` | number | Redis database | — | `0` | no | `0` | — |
| `redis.poolSize` | number | Pool size | — | — | no | `10` | — |
| `redis.minIdleConns` | number | Min idle connections | — | — | no | — | — |
| `redis.maxActiveConns` | number | Max active connections | — | — | no | — | — |
| `redis.readTimeout` | duration | Read timeout | — | `3s` | no | `3s` | — |
| `redis.writeTimeout` | duration | Write timeout | — | `3s` | no | `3s` | — |
| `redis.dialTimeout` | duration | Dial timeout | — | `5s` | no | `5s` | — |
| `redis.tls.ca` | text | CA file | — | `""` | no | — | path |
| `redis.tls.cert` | text | Client certificate | Both or neither. | `""` | no | — | path |
| `redis.tls.key` | secret | Client key | Write-only. | `""` | no | — | path |

**Visibility**

| Field / section | `availableWhen` | When false |
| --- | --- | --- |
| `burst` | `average` is set | hidden until an average exists |
| `sourceCriterion.ipStrategy` | `clientIpTrusted` | option disabled with the trust sentence |
| `sourceCriterion.requestHeaderName` | header option chosen | hidden |
| `sourceCriterion.requestHost` | host option chosen | hidden |
| `ipStrategy.excludedIPs` | `depth` empty or `0` | hidden |
| `ipStrategy.ipv6Subnet` | client-IP option chosen | hidden |
| `redis` section | cluster toggle on | hidden |
| `redis.password` / `redis.tls.key` | `secretStore` | disabled: `This kind reads a secret. Connect a secret store first.` |
| `redis.*` | `traefikVersion >= 3.5` and `canDial(first endpoint)` | disabled with the version/egress sentence |

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| average floor | problem | `Average must be at least 1 request. Traefik treats 0 as disabled.` |
| burst floor | problem | `Burst must be at least 1.` |
| burst >= average | problem | `Burst must be at least the average rate; Traefik silently rate-limits when it is lower.` |
| period format | problem | `Use a period like 500ms, 1s, 1m or 1h.` |
| period positive | problem | `The period must be greater than zero.` |
| one criterion | problem | `Choose one grouping: client IP, a header, or the request host.` |
| trusted client IP | problem | `The ingress cannot trust a client-supplied address here. Configure forwarded headers at the edge first.` |
| ipv6 range | problem | `The IPv6 subnet must be between 1 and 128.` |
| redis endpoints | problem | `Use host:port endpoints, for example redis:6379.` |
| redis secret | problem | `This kind reads a secret. Connect a secret store first.` |
| redis TLS pair | problem | `Provide both the client certificate and its key, or neither.` |
| insecure skip verify | problem | `insecureSkipVerify disables the TLS check; it is not offered.` |
| redis reachable | problem | `The ingress cannot reach <endpoint>. Allow the address, or use a reachable Redis.` |
| per-task state | warning | `The limit is per ingress task; <n> tasks allow up to <n>× this rate.` |
| spoofable criterion | warning | `A client-supplied header used as the bucket key is spoofable unless a trusted hop overwrites it.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `average` | `rateLimit.average` | `chain` | buckets per criterion |
| `burst` | `rateLimit.burst` | `chain` | burst allowance |
| `period` | `rateLimit.period` | `chain` | window |
| `sourceCriterion` | `rateLimit.sourceCriterion` | `none` | which key the counter uses |
| `redis.*` | `rateLimit.redis` | `none` | shares the counter across tasks |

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

**Explain.** Summary: `100 r/s per request host, burst 200`. Transformation:

```
20 requests in one second, per host, average 10 burst 10
  → requests 1-10: 200
  → requests 11-20: 429 Too Many Requests

request 21, next second: 200
```

**Scope.** Shareable, with one fact the editor must state: a definition renders **once**, so
every route that references it shares the same limiter. Sharing a global `rateLimit` is
therefore a shared budget, not a per-service budget. Default scope: service. Group scope is
correct for a deliberate shared tenant quota; global is correct only with `redis`
(cluster-wide) or as an explicit platform-wide ceiling. Per-environment values routinely
change `average`/`burst`; the criterion and the Redis connection are definition-level.

**Acceptance**

- unit: 22a §8.1 #17–#19 render exactly; `average: 0` refused (N12); `average: 100, burst: 50` refused (N13); two criteria refused (N14); `ingressTasks: 3` returns the per-task warning; `secretsAvailable: false` refuses `redis.password`.
- browser: `NET-K-rateLimit` — enter average 100, assert the burst field's hint and that 50 is refused; open "Group by", choose header, assert the header field appears and the IP strategy disappears; assert the summary sentence on the entry row.

---

### 2.11 `inFlightReq` — phase 3, middleware

| | |
| --- | --- |
| Traefik key | `inFlightReq` |
| Wire shape | `{ amount: number, sourceCriterion?: { ipStrategy?, requestHeaderName?, requestHost? } }` |
| State | per task |
| Product rules | `amount >= 1`; one criterion; absent criterion groups by host (22a §3.17) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `amount` | number | Concurrent requests | Maximum requests in flight for one bucket. | — | yes | `50` | req |
| `sourceCriterion` | `discriminator` | Group by | Default is the request host, unlike rate limit. | request host (no key emitted) | no | — | — |
| `sourceCriterion.requestHost` | switch | Request host | One bucket per host. Omitted at render because it is Traefik's default. | `—` | cond host | — | — |
| `sourceCriterion.requestHeaderName` | text | Header | Bucket key is this header's value. | — | cond header | `X-Tenant` | header |
| `sourceCriterion.ipStrategy.depth` | number | Trusted proxy depth | — | `0` | cond client IP | `1` | hops |
| `sourceCriterion.ipStrategy.excludedIPs` | tags | Excluded addresses | Ignored when `depth` is set. | `[]` | cond client IP | — | — |
| `sourceCriterion.ipStrategy.ipv6Subnet` | number | IPv6 subnet | — | — | cond client IP | `64` | bits |

**Visibility.** Same discriminator and trust rules as `rateLimit`. The only difference the
form must state: with no criterion, Traefik groups by `requestHost`, so every client on a
host shares one cap.

`burst` is **not** hidden when `period` is omitted: `period` defaults to `1s`, so a burst
still applies to a one-second window. The field is gated on `average` instead, which is the
value it is compared against, and the period's unit drives the summary sentence
(`100 requests per 1s`). Hiding burst behind an optional period would remove a real
behaviour from a valid config.

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| amount floor | problem | `Amount must be at least 1. Traefik treats 0 as unlimited.` |
| one criterion | problem | `Choose one grouping: client IP, a header, or the request host.` |
| trusted client IP | problem | `The ingress cannot trust a client-supplied address here. Configure forwarded headers at the edge first.` |
| ipv6 range | problem | `The IPv6 subnet must be between 1 and 128.` |
| shared cap | notice | `Without a criterion, every client on this host shares the cap.` |
| per-task state | warning | `The limit is per ingress task; <n> tasks allow up to <n>× this amount.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `amount` | `inFlightReq.amount` | `chain` | caps concurrent requests |
| `sourceCriterion` | `inFlightReq.sourceCriterion` | `none` | bucket key |

```json
{ "inFlightReq": { "amount": 50, "sourceCriterion": { "ipStrategy": { "depth": 1 } } } }
```

**Explain.** Summary: `at most 50 requests in flight per request host`. Transformation:

```
50 slow requests in flight for shop.example.com
  → request 51: 429 Too Many Requests
  → the 51st is accepted as soon as one of the 50 finishes
```

**Scope.** Shareable; same shared-instance caveat as `rateLimit`. Service scope is the
default because a concurrency cap is a backend capacity fact.

**Acceptance**

- unit: `render({ amount: 50 })` equals `{"inFlightReq":{"amount":50}}` (22a §8.1 #20); `requestHeaderName` variant equals #21; `amount: 0` refused (N15); two criteria refused.
- browser: `NET-K-inFlightReq` — set 50, assert the "shared per host" notice; switch to header, assert the notice disappears and the summary names the header.

---

### 2.12 `retry` — phase 4, middleware

| | |
| --- | --- |
| Traefik key | `retry` |
| Wire shape | `{ attempts: number, initialInterval?: string }` |
| Product rules | `attempts >= 1`, cap 10; retries network errors only (22a §3.18) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `attempts` | number | Attempts | Total tries, the first included. `1` means no retry. | — | yes | `4` | — |
| `initialInterval` | duration | Initial wait | The maximum wait is twice this value. | `0s` | no | `100ms` | — |

**Visibility**

| Field | `availableWhen` | When false |
| --- | --- | --- |
| replay acknowledgement | `bodyMethod && !hasBuffering` | the warning and its checkbox are hidden |
| `initialInterval` | always | — |

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| attempts floor | problem | `Attempts must be at least 1. 1 means one try and no retry.` |
| attempts cap | problem | `Attempts above 10 amplify a failing backend; the maximum is 10.` |
| interval format | problem | `Use a duration like 100ms, 2s or 1m.` |
| body replay | warning + ack | `A retried body may arrive twice. Add buffering, or acknowledge the replay.` |
| breaker masking | warning | `retry and circuitBreaker are both phase 4; retry can mask the failures the breaker counts.` |
| network only | notice | `Traefik retries on network errors, not on a 5xx response.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `attempts` | `retry.attempts` | `chain` | retries the request to the service |
| `initialInterval` | `retry.initialInterval` | `chain` | backoff between tries |

```json
{ "retry": { "attempts": 4, "initialInterval": "100ms" } }
```

**Explain.** Summary: `retries a network failure up to 3 times, starting at 100ms`. Transformation:

```
GET https://shop.example.com/v1/orders
  → backend connection reset
  → wait 100ms, retry
  → backend 200 OK   (returned to the client once)

GET … → backend 503
  → returned as 503; no retry
```

**Scope.** Shareable at all three scopes. Service is the default because the setting encodes
backend reliability; global would apply one backoff policy to every backend regardless of
its health profile. `attempts` is the canonical per-environment value (staging retries less).

**Acceptance**

- unit: `render({ attempts: 4, initialInterval: '100ms' })` equals 22a §8.1 #22; `attempts: 0` refused (N16); a POST route with no `buffering` returns the acknowledgement warning (N17); `attempts: 11` refused.
- browser: `NET-K-retry` — set 4, assert the hint says "total tries"; add `buffering` to the chain and assert the acknowledgement disappears; assert the explain block shows a `503` not being retried.

---

### 2.13 `compress` — phase 5, middleware

| | |
| --- | --- |
| Traefik key | `compress` |
| Wire shape | `{ excludedContentTypes?, includedContentTypes?, encodings?, defaultEncoding?, minResponseBodyBytes? }` |
| Product rules | exclude XOR include; exact MIME types; one per chain; last entry (22a §3.20) |

**Fields**

| Key | Control | Label | Hint | Default | Req | Placeholder | Unit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| content-type mode | `discriminator` (`excludedContentTypes`, `includedContentTypes`) | Content types | Exclude a list, or compress only a list. | exclude | yes | — | — |
| `excludedContentTypes` | tags | Never compress | Exact MIME types. `text/*` and `*` never match. | `[]` | cond exclude | `text/event-stream` | — |
| `includedContentTypes` | tags | Only compress | Exact MIME types. | `[]` | cond include | `application/json` | — |
| `encodings` | multiselect (`gzip`, `br`, `zstd`) | Encodings | Negotiated by `Accept-Encoding`. | `gzip, br, zstd` | no | — | — |
| `defaultEncoding` | select (`""`, `gzip`, `br`, `zstd`) | Default encoding | Empty means negotiate only. | `""` | no | — | — |
| `minResponseBodyBytes` | quantity | Minimum response size | Smaller responses are not compressed. | `1024` | no | `1024` | B |

**Visibility**

| Field | `availableWhen` | When false |
| --- | --- | --- |
| `excludedContentTypes` | mode is exclude | hidden; the discriminator clears it |
| `includedContentTypes` | mode is include | hidden |
| `defaultEncoding` | `encodings` non-empty | hidden |
| encoding option | in `encodings` | option disabled: `Add the encoding to the list first.` |
| section | always | — |

`compress` legitimately accepts `{}` and renders `{"compress":{}}` (22a §8.1 #12). The
descriptor still shows all five fields with their defaults, so step 2 of the add sheet is
never an empty form; the summary reads `compresses responses above 1 KB with gzip, br or zstd`.

**Validation**

| Rule | Severity | Message |
| --- | --- | --- |
| exclude XOR include | problem | `Exclude content types or include content types, not both.` |
| MIME exact | problem | `Use an exact MIME type like application/json; Traefik does not expand text/* or *.` |
| encodings present | problem | `Choose at least one encoding.` |
| default encoding | problem | `The default encoding must be one of the selected encodings.` |
| min size | problem | `The minimum response size cannot be negative.` |
| one per chain | problem | `One compression step per chain.` |
| last entry | warning | `compress is phase 5; entries after it walk the response after compression.` |
| SSE | warning | `Compressing text/event-stream breaks streaming; add it to excludedContentTypes.` |

**Mapping**

| Config key | Traefik | Override | Route effect |
| --- | --- | --- | --- |
| `excludedContentTypes` | `compress.excludedContentTypes` | `chain` | response types left alone |
| `includedContentTypes` | `compress.includedContentTypes` | `chain` | response types compressed |
| `encodings` | `compress.encodings` | `chain` | negotiated encodings |
| `defaultEncoding` | `compress.defaultEncoding` | `chain` | encoding when the client sends none |
| `minResponseBodyBytes` | `compress.minResponseBodyBytes` | `chain` | size floor |

```json
{
  "compress": {
    "excludedContentTypes": ["text/event-stream", "application/grpc"],
    "encodings": ["zstd", "br", "gzip"],
    "minResponseBodyBytes": 1024
  }
}
```

**Explain.** Summary: `compresses responses over 1 KB with zstd, br or gzip; skips text/event-stream`. Transformation:

```
GET https://shop.example.com/app.js
    Accept-Encoding: br, gzip
  → 200 OK
    Content-Encoding: br
    Vary: Accept-Encoding
    (body compressed)

GET …/events
  → 200 OK, no Content-Encoding
```

Response direction: `compress` is phase 5, so it sees the backend response first and the
`headers` step last. The explain panel states that reversal explicitly.

**Scope.** Shareable at all three scopes; a response transform has no route dependency.
Global is the common baseline. Service scope when one service already compresses and a
second pass would double-encode.

**Acceptance**

- unit: `render({})` equals `{"compress":{}}` (22a §8.1 #12); #13 and #14 render exactly; `excludedContentTypes: ['*']` refused (N35); a second `compress` in the chain refused.
- browser: `NET-K-compress` — open the kind, assert the five fields and the `1 KB` default; switch to "only compress", assert the exclude list is cleared and the summary changes.

---

## 3. Cross-kind behaviour the forms share

### 3.1 One auth kind

`basicAuth`, `digestAuth` and `forwardAuth` are mutually exclusive in a chain (22a §1,
§4.3). The form does not hide the kind; it shows it and reports
`A chain can have one sign-in method. Two would run twice and the second would never see the credentials.`
This is a chain-level rule, so it is evaluated in `kinds/conflicts.ts` with the resolved
chain, not by any single descriptor.

### 3.2 Phase is advice, position is law

A form never reorders a chain. Adding a `headers` entry at the end of a chain whose
`rateLimit` is already at the end is accepted and flagged as out of phase; the operator
reorders explicitly (22b §2.3). The descriptor exposes `phase` only so the picker can group
kinds and the conflict renderer can explain the reversal.

### 3.3 Values versus overrides versus definitions

| Layer | Who edits it | What the editor shows |
| --- | --- | --- |
| definition `config` | the definition page | every field, with defaults |
| value row (`envKind`) | the definition page's Environments tab | only fields with `override: 'value'` |
| chain entry `overrides` | the chain entry menu | only fields with `override: 'chain'` |
| route `redirects` | the route inspector | `redirectScheme` fields |

An override editor is the same renderer with a filter and a different save target. It shows
the resolved parent value beside each field and a "use inherited value" reset. A field that
is not overridable is shown read-only with the reason (`This value carries a credential and
is set on the definition.` / `This is structural and cannot vary per chain.`).

### 3.4 What `cors` + `headers` do when both exist

`cors` renders into `headers`. The compiler merges the CORS keys into the chain's `headers`
object and refuses two values for the same key. The editor therefore:

- hides the `headers` CORS section when the chain has a `cors` entry (§2.7 Section E);
- shows a note on the `cors` entry naming the `headers` entry it merges into;
- reports `This chain already sets CORS through a headers entry; edit it there.` when both
  set the same key, instead of rendering two `headers` objects that race.

---

## 4. The generic renderer contract

### 4.1 Types

```ts
export type EditorControl =
    | 'text' | 'textarea' | 'number' | 'quantity' | 'duration' | 'switch'
    | 'select' | 'multiselect' | 'tags' | 'map' | 'secret' | 'rows'
    | 'disclosure' | 'discriminator'

export type EditorUnit =
    | 's' | 'ms' | 'B' | 'req' | 'hops' | 'bits' | 'port' | 'path' | 'header' | null

/** Evaluated server-side; the browser receives `shown` + `reason`. */
export type EditorCondition =
    | { fact: 'tls'; is: 'edge' | 'acme' | 'none' }
    | { fact: 'clientIp'; is: 'direct' | 'trusted-proxy' | 'tunnel' }
    | { fact: 'secretsAvailable'; is: boolean }
    | { fact: 'traefikVersion'; atLeast: string }
    | { fact: 'ingressTasks'; greaterThan: number }
    | { field: string; equals: string | number | boolean }
    | { field: string; isSet: true }
    | { chainHas: string }
    | { route: 'schemeRedirect' | 'bodyMethod' | 'public'; is: boolean }
    | { not: EditorCondition }
    | { any: readonly EditorCondition[] }
    | { all: readonly EditorCondition[] }

export type EditorOption = {
    readonly value: string
    readonly label: string
} | {
    /** A mutually exclusive group of real keys, never a synthetic key. */
    readonly value: string
    readonly label: string
    readonly keys: readonly string[]
}

export type EditorField = {
    /** Dot path inside `config`. Also the issue `path` after the `config.` prefix. */
    readonly key: string
    readonly control: EditorControl
    readonly label: string
    readonly hint?: string
    readonly placeholder?: string
    readonly unit?: EditorUnit
    /** Render default. Absent means Traefik's own default applies. */
    readonly default?: string | number | boolean | readonly string[]
    readonly required?: boolean
    /** Never returned by a read; the editor renders "saved, unchanged". */
    readonly secret?: boolean
    /** Where the field may be changed: definition, value row, chain entry. */
    readonly override: 'chain' | 'value' | 'none'
    readonly options?: readonly EditorOption[]
    /** A `select` may accept a value outside `options` (header policies, referrer policies). */
    readonly allowCustom?: boolean
    readonly item?: { readonly control: 'text' | 'number'; readonly label: string }
    readonly rows?: readonly { readonly key: string; readonly control: 'text' | 'secret' }[]
    readonly when?: EditorCondition
    /** Nested fields for `disclosure`; omitted for leaf controls. */
    readonly fields?: readonly EditorField[]
}

export type EditorSection = {
    readonly id: string
    readonly label: string
    readonly description?: string
    readonly collapsed?: boolean
    readonly when?: EditorCondition
    readonly fields: readonly EditorField[]
}

export type EditorRule = {
    /** Stable id, e.g. 'rateLimit.burst.above-average'. Used by tests and analytics. */
    readonly id: string
    readonly severity: 'problem' | 'warning' | 'notice'
    readonly stage: 'schema' | 'cross' | 'chain' | 'route' | 'capability'
    /** `config.average`, `config.sourceCriterion`, `entries[2]`. */
    readonly paths: readonly string[]
    readonly message: string
    readonly fix?: { readonly label: string; readonly kind: 'focus' | 'remove' | 'open'; readonly target?: string }
    readonly ack?: { readonly key: string; readonly label: string }
    readonly when?: EditorCondition
}

export type KindEditorDescriptor = {
    /** Built-in id or an extension kind id; not the closed `MiddlewareKindId` union. */
    readonly kind: string
    readonly version: number
    readonly label: string
    readonly description: string
    readonly traefikKey: string
    readonly attach: 'middleware' | 'service'
    readonly phase: 0 | 1 | 2 | 3 | 4 | 5
    readonly mounts: readonly ('chain' | 'route')[]
    readonly scopes: readonly ('global' | 'group' | 'service')[]
    readonly sections: readonly EditorSection[]
    readonly rules: readonly EditorRule[]
    readonly acceptance: {
        readonly render: string     // the §8.1 pair id or the unit case name
        readonly form: string       // the qa case id
    }
}
```

### 4.2 What is on the wire, and what is not

The descriptor is JSON-serializable. `summary(config)` and `explain(config, sample)` are
**functions in the same server module**, not fields of the wire object:

```ts
export type MiddlewareKind = {
    /* …existing fields from 22c §3… */
    readonly editor: KindEditorDescriptor
    readonly summary: (config: ResolvedConfig) => string
    readonly explain: (config: ResolvedConfig, sample: SampleRequest) => readonly ExplainStep[]
}
```

`GET /ingress/kinds` returns `editor` inside `kindInfoSchema` (22c §2.5). `summary` is
already materialized on `chainEntryViewSchema.summary`; `explain` is behind
`POST /ingress/explain`. A function on the wire would be untestable, unversioned and
impossible to cache, which is why the split is explicit.

`ExplainStep` extends the trace vocabulary of 22b §3.1: `kind`, `position`, `changes`
(`strips /v1 → /orders`), `outcome`, `tone`, plus one `sample` with the request and the
transformed request/response. The descriptor's `rules[].message` is the same string the
save endpoint returns, so the form never invents wording.

### 4.3 Rendering algorithm

1. **Resolve** the descriptor for `(kind, kindVersion)`. Unknown version → the read-only
   unsupported row; no raw editor (22b §7).
2. **Evaluate conditions** with `{ facts, lane, chain, route, resolvedParent }`. Produce
   `shown` + `reason` per field and per section. Conditions are evaluated once per form
   open and once per preview response; a stale condition set is a bug, not a cache.
3. **Render sections** in declared order. A `disclosure` renders its nested fields; a
   `discriminator` renders its options as a segmented control and, on change, sets the
   chosen group's keys and removes the others. It never writes a key outside `keys`.
4. **Render fields** with `label`, `hint` (`aria-describedby`), `placeholder`, `unit`
   (suffix inside the field), and `required` (`aria-required`). A `secret` field is empty on
   read with the text `saved, unchanged` and never round-trips the value.
5. **Submit the draft** to `POST /ingress/preview` on a 300 ms debounce and on blur of any
   field. The payload is the whole `config`, not the delta.
6. **Render issues** by `paths`: a field issue sets `aria-invalid` and shows the message
   under the control; a section issue shows an `InlineAlert` at the section head; a
   chain-level issue renders above the save bar with its fix. Focus moves to the first
   `problem` after a blocked save.
7. **Gate the save** on `problems === 0` and every `warning` acknowledged, bound to the
   preview hash (22b §4.5).
8. **Fallback:** a schema keyword outside this vocabulary renders a `Textarea` for that key
   with the banner `This field uses a form control that this build does not support. It is
   validated on save.` The key is still submitted. No key is dropped.

### 4.4 Why bespoke editors are unnecessary

1. **The Traefik key is already in the renderer.** A second schema in the dashboard would be
   a second truth. The existing registry proves the risk: it accepts `stripPrefix.forceSlash`
   while the catalogue removed it, and accepts `cors.allowedOrigins` while the catalogue says
   `allowOrigins`. One descriptor per kind keeps one vocabulary.
2. **Every refusal is already a server function.** `burst >= average`, one auth kind,
   `mem <= max`, Go regexp compilation and `depth`/`excludedIPs` are cross-field or
   cross-definition. Re-implementing them in the browser produces a form that disagrees with
   the compiler exactly where the operator cannot see it.
3. **The extension seam requires it.** A registered extension kind (22 §3.3) must appear in
   the picker and the form without a dashboard release. That is only possible if the form is
   driven by data the API serves. A bespoke component per kind closes the seam permanently.
4. **The QA harness is per kind, not per component.** One renderer means one focus model, one
   error placement, one keyboard contract, and one browser case per kind that exercises the
   real controls instead of a bespoke layout.
5. **The control choice is data, not design.** `map` vs `tags` vs `rows` is a decision about
   the wire shape. It belongs in the descriptor next to the key. "Bespoke" here would mean a
   different control for the same shape, which is churn, not UX.

What *is* bespoke, and stays bespoke: the kind picker (phase groups, availability matrix),
the ordered entry list (drag, move up/down, locks), the explain trace, and the document
diff. Those are shells around the descriptor; none of them contains kind-specific field
knowledge.

### 4.5 Descriptor tests

- `editor-descriptors.spec.ts` (new, pure): every kind has `>= 1` section and `>= 1` field;
  every `field.key` resolves inside the kind's strict schema; every `default` passes the
  schema; every `rule.paths` entry names a real field or a known envelope path
  (`entries[i]`); every `scopes` value is legal for the kind; `redirectScheme` has
  `mounts: ['route']` and `scopes: []`; `grpcWeb` has `scopes: ['service']`.
- A snapshot per descriptor. A field rename is a visible diff in review, not a silent form
  change.
- A table test: for each `rule`, the fixture that triggers it returns the message verbatim
  from `validateMiddleware` / `conflicts.ts`. A message that exists only in the descriptor
  is a failing test.

---

## 5. Per-kind acceptance matrix

| Kind | Unit render | Refusal cases | Browser case |
| --- | --- | --- | --- |
| `stripPrefix` | 22a §8.1 #8 | N3, empty prefixes | `NET-K-stripPrefix` |
| `redirectScheme` | #5, #6 | N9, N10, double redirect | `NET-K-redirectScheme` |
| `ipAllowList` | #25, #26 | N20, N21, depth+excluded | `NET-K-ipAllowList` |
| `basicAuth` | #27 | N22, N23, N24 | `NET-K-basicAuth` |
| `digestAuth` | #28 | `user:realm:hash`, N24 | `NET-K-digestAuth` |
| `forwardAuth` | #29, #30 | N25–N28 | `NET-K-forwardAuth` |
| `headers` | #1–#3 | N4–N8 | `NET-K-headers` |
| `cors` | #4 | wildcard+credentials, merge | `NET-K-cors` |
| `grpcWeb` | #34 | N34, wildcard without auth | `NET-K-grpcWeb` |
| `rateLimit` | #17–#19 | N12–N14, per-task warning | `NET-K-rateLimit` |
| `inFlightReq` | #20, #21 | N15, two criteria | `NET-K-inFlightReq` |
| `retry` | #22 | N16, N17 | `NET-K-retry` |
| `compress` | #12–#14 | N35, duplicate compress | `NET-K-compress` |

Each browser case uses only `goto/click/fill/assertText/assertNoText/assertDisabled/
capturePath` (22c §6.5) and asserts three things per kind: the form is not empty, a refused
value produces the named message, and the summary sentence appears on the entry row.

---

## 6. Gap list — `packages/capabilities/src/middleware.ts`

The file implements all 13 kinds (`MiddlewareKindId`, 439 lines), so the gap is **not**
presence. `digestAuth`, `cors` and `grpcWeb` are present. The gaps are contract,
vocabulary and metadata.

### 6.1 Blocking: the descriptor cannot be served correctly today

| # | Gap | Evidence | Editor consequence |
| --- | --- | --- | --- |
| G1 | No editor metadata at all | `MiddlewareKind` has `id`, `traefikKey`, `label`, `phase`, `secret`, `schema`, `requirements`, `validate`, `render` | no field label, hint, default, unit, visibility, placeholder or override policy; the form can only fall back to a JSON `Textarea` — the exact "bare type selector" failure |
| G2 | `phase` is a 4-value enum | `'request' \| 'response' \| 'auth' \| 'routing'` (line 40) | six phases collapse into four (`stripPrefix` and `redirectScheme` are both `routing`; `cors` is `response`, `grpcWeb` is `request` although both are phase 2); the explain order, the conflict matrix and the picker grouping cannot be derived |
| G3 | No `version` and no version list | kind object has no `version`; `kindVersion` exists only on the definition | `MIDDLEWARE_VERSION_UNSUPPORTED` is unreachable from this module, and a v2 schema has nowhere to live |
| G4 | `validate` has no chain context | `(config) => issues` (line 49) | every chain rule in §2 is unenforceable here: one auth kind, duplicate `compress`, `retry` without `buffering`, `stripPrefix`+`addPrefix`, phase order |
| G5 | No redaction metadata | `secret?: boolean` is kind-level only | the read model cannot know that `forwardAuth.tls.key`, `rateLimit.redis.password`, `basicAuth.users` and `digestAuth.users` are the secret keys, so `GET /ingress/compiled` cannot redact per field |
| G6 | No `attach` on the kind | only `traefikKey` | the compiler envelope (`{attach, key, value}` in 22a §8) must be inferred; the renderer returns the bare inner object, a second shape |
| G7 | `CapabilityFacts` is the wrong fact set | `Pick<CapabilityFacts, 'tls' \| 'traefikVersion'>` from `ids.ts:60`, where `tls: boolean` means the **service** has TLS | the editor's `availableWhen` needs `tls: 'edge' \| 'acme' \| 'none'`, `lane`, `ingressTasks`, `canDial` and `secretsAvailable` (22c §4.5); `facts.tls === false` says nothing about whether the public lane serves HTTPS |
| G8 | `Requirements` is only `tls` and `traefikMin` | no `egress`, `perTaskState`, `secret`, `clientIp`, `serviceRef` or `streaming` | `ipAllowList`/`rateLimit`/`inFlightReq` cannot refuse an untrusted client-IP source; `forwardAuth` cannot refuse an unreachable address; the per-task warning cannot be derived; `grpcWeb` cannot refuse an HTTP/1.1 backend; `errors` cannot require a service reference (22a K1, K2) |

### 6.2 Schema divergences from the catalogue (the wire contract is wrong)

| # | Kind | Current `middleware.ts` | `22a` requires | Effect on the editor |
| --- | --- | --- | --- | --- |
| G9 | `headers` | only `customRequestHeaders`, `customResponseHeaders` (lines 93-96) | ~25 keys: HSTS, framing, CSP, referrer, permissions, `allowedHosts`, `hostsProxyHeaders`, `sslProxyHeaders`, CORS subset | §2.7's six sections cannot be rendered; five of six would be empty, and the security headers the product sells are unsupported |
| G10 | `rateLimit` | `burst` optional and `nonnegative`, no cross-field rule; no `sourceCriterion`, no `redis` | `burst >= 1` and `>= average`; `sourceCriterion` with at most one strategy; `redis` since 3.5 | a zero burst passes; the "group by" discriminator has no schema; cluster-wide limits impossible; N13 unreachable |
| G11 | `inFlightReq` | `amount` only | plus `sourceCriterion` (`ipStrategy` / `requestHeaderName` / `requestHost`) | the form can only offer one number; the host-vs-IP distinction is unexpressible |
| G12 | `retry` | `attempts >= 1` only | cap 10; `initialInterval` default `0s` | the amplification guard is a descriptor rule with no schema behind it; a hand-written client can save 1000 attempts |
| G13 | `stripPrefix` | `forceSlash?: boolean` is accepted and rendered (lines 182-189) | `forceSlash` removed in v3 (22a §3.4, §5) | the editor must hide a key the API still accepts; N3 cannot pass |
| G14 | `redirectScheme` | blanket `scheme === 'http'` refusal with an edge-specific sentence (lines 201-209) | refuse `http` only when `tls !== 'none'`; gate `https` on `tlsPresent`, `acme`, `edge`+forwarded scheme; `port` 1–65535; double-redirect | a `tls: 'none'` stack gets a message about an edge it does not have; the acme/edge refusals are missing |
| G15 | `compress` | `excludedContentTypes`, `minResponseBodyBytes` | plus `includedContentTypes`, `encodings`, `defaultEncoding`; exclude XOR include; exact MIME; one per chain; last entry | the encoding section cannot exist; N35 (glob) unreachable |
| G16 | `ipAllowList` | `sourceRange` only | plus `ipStrategy` (`depth`, `excludedIPs`, `ipv6Subnet`) and `rejectStatusCode`; `depth`+`excludedIPs` refused; trust requirement | §2.3's conditional section has no schema; N21 unreachable |
| G17 | `basicAuth` | `users` only, regex `^[^:]+:.+$` | `secretRef`, `usersFile`, `realm`, `headerField`, `removeHeader`; hash-prefix allow-list; `secret: true` as a save gate | `ops:hunter2` passes today; the credential-source discriminator, realm and identity header cannot be edited |
| G18 | `forwardAuth` | `trustForwardHeader: z.literal(true)` (line 281); `isPublicHttps` requires `https` and rejects RFC1918 | always emit `true` **or** `false`; default `false`; refuse `true` only on the public lane; `address` may be `http` on a reachable mesh host; refuse only metadata/link-local (SSRF) | the safe default is unrepresentable, and the catalogue's own example `http://auth.internal:9000/verify` is refused; the editor would have to lie about the value |
| G19 | `digestAuth` | `users` regex `^[^:]+:.+$` = `user:hash` | `user:realm:hash` (`htdigest`), realm agreement warning | a digest line Traefik cannot use is accepted; the three-column `rows` control has no schema |
| G20 | `cors` | keys `allowedOrigins`, `allowedMethods`, `allowedHeaders`, `exposedHeaders`; `allowedOrigins` optional; no regex; no defaulted methods/headers | `allowOrigins` (required, min 1), `allowMethods`, `allowHeaders`, `exposeHeaders`, `allowOriginRegex`; defaults emitted | the editor must use one vocabulary; today the API and the catalogue disagree on four key names, and a stored `allowedOrigins` would not match the documented descriptor |
| G21 | `grpcWeb` | `allowOrigins` optional | required, min 1; `*` only with an auth kind; backend must be h2c/HTTP2 | an empty origin list saves and renders a middleware that allows nothing; the wildcard gate is descriptor-only |
| G22 | `headers` + `cors` merge | no rule | `cors` merges into `headers`, conflicting values refused | two `headers` objects can be published for one chain; the console cannot name the winner |

### 6.3 Structural: what is correctly absent, and what the registry cannot express

`chain` and `weighted` are correctly absent as kinds. The registry's own shape is not
extension-capable, however: `MiddlewareKindId` is a closed union of 13 literals and
`MIDDLEWARE_KINDS` is a `Record<MiddlewareKindId, MiddlewareKind>`, so a new kind means a
source edit to the union, the record and any exhaustive switch. The P4 seam (22 §3.3:
`register(kind, 'extension')`, `source: 'builtin' | 'extension'`, `provider`) is therefore
unreachable, and the kind picker can never render an extension's label or provider name.
The registry must key on `string` and derive the built-in union from the registered keys.

| Kind | Status in the registry | Why it must not become an editor kind |
| --- | --- | --- |
| `chain` | not in `MiddlewareKindId` | it is the aggregate the dashboard edits, not an entry; offering it in the picker creates a chain that references a chain, which 22 §4.3 refuses. The chain descriptor is the chain page, not a `KindEditorDescriptor`. |
| `weighted` | not in `MiddlewareKindId` | it is a **service** (`attach: 'service'`, 22a §2), attached to the route's `split`; a middleware editor that renders `http.services.<name>.weighted` would save a config the compiler cannot attach to a router's `middlewares` array |
| `trafficSplit` | not a kind | the split percentages are route rollout state, not a stored middleware config (22 §5.4) |
| `errors` | not implemented | needs a service reference and a route-graph loop check (22a §3.12, K2/K6); until `requirements.serviceRef` exists, a form could save a dangling reference |
| `buffering`, `circuitBreaker`, `addPrefix`, `replacePath`, `replacePathRegex`, `redirectRegex` | not implemented | they are in 22 §3.1's 19; the 13 here are the ones with an operator-facing form today. Adding them is the same descriptor shape, not a new pattern. |

`chain` and `weighted` appearing in the same catalogue table as middleware kinds (§2) is
why the picker must filter by `mounts` and `attach`, not by "is in the catalogue".

### 6.4 Order of work

1. **G1–G8 first.** Without field metadata, numeric phases, versioning, chain context and
   the ingress fact set, no descriptor can be served. This is the prerequisite for every
   kind section above.
2. **G9, G10, G16, G17** next: the four kinds where the current schema is a strict subset of
   the catalog. Each new key is a field table row, a rule and a render pair.
3. **G13, G18, G19, G20, G21** are contract corrections, not additions. They change stored
   documents, so they need a `kindVersion` bump and a migration/report for existing rows
   (22c P1 backfill already reports rather than guesses).
4. **G22** is one compiler rule plus one visibility condition; it should ship with G9.
5. **G11, G12, G14, G15** complete the 13 editors. None of them needs a bespoke component:
   each is sections, fields, rules and one render pair.
