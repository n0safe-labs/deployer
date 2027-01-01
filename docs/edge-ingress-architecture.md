# Edge and ingress architecture — lanes + pluggable edge

> **Rewritten 2026-11-16** to the lane model (`DOC-014`). The previous text
> described a single stack-wide provider mode (`local | wireguard | tunnel |
> direct`) and a `LocalIngressForwarderService`; neither exists. Source of truth
> for the model is `packages/contracts/entities/src/entities/ingress/`.

## Layers

Reachability is four independent layers, each with its own extension point:

| Layer | What it is | Extension point |
|---|---|---|
| network | WireGuard between members | mesh agent |
| ingress | Traefik + lanes (local / private / public) | `ingress.lanes` cluster setting |
| edge | how the **public** lane reaches Traefik | edge providers |
| dns | where a name points | DNS providers |

Adding a provider never edits another layer.

## Lanes, not a mode

A single mode cannot express "reachable from this machine **and** from the mesh
**and** publicly", nor "this app is internal, that one is public". Reachability
is therefore a set of lanes that can be on at the same time, each a Traefik
entrypoint with its own door (`lanes.schema.ts`):

| Lane | Default | Door | Generated domain |
|---|---|---|---|
| `local` | always on | loopback on every node | `*.deployer.localhost` (RFC 6761, no DNS) |
| `private` | opt-in | node's mesh address (+ optional LAN) | `*.<private domain>` (`deployer.internal` by default) |
| `public` | opt-in | exactly one edge provider | `*.<public domain>` |

Every route has a `visibility` that picks its lanes:

- `private` → local + private (no public router exists, so the public lane 404s it)
- `public` → local + private + public

`lane-traefik-config.ts` is pure: lanes + domains + routes in, the exact Traefik
dynamic config out. One router per (route, lane), bound to that lane's entrypoint
only, so a router on `local` can never answer a request that arrived on `public`.
`public-tls` is used when the public edge asks Traefik itself to obtain
certificates (`direct` + ACME); a tunnel edge that terminates TLS keeps plain
`public` routers.

Doors are nginx containers the mesh agent runs on each node, bound to loopback,
the mesh address or the LAN address. They converge by config hash, wait for the
port holder, and include a rescue lane for the API and web when Traefik answers
502/503/504. `node.doors` is published into the roster so the UI can show it.

## Edge providers

The public lane names a registered edge provider (`edgeProviderIdSchema`) and
its options; the lane stays provider-agnostic, so a new provider needs no lane
schema change. Two are registered:

| Provider | Kind | What it does |
|---|---|---|
| `cloudflare-tunnel` | tunnel | one tunnel per stack, wildcard ingress rule, replicated connectors that dial out; no node opens a port and no node needs a public address |
| `direct` | inbound | every node publishes `:80` (and `:443` with ACME) to Traefik's public entrypoints; the public domain resolves to the nodes' declared public addresses |

Each provider describes itself with an `EdgeProviderDescriptor` — label,
summary, option fields, `opensInboundPorts`, `usesProviderAccount`,
`servesHttps`. The web renders the edge form from that catalog, so a new provider
appears without a UI change. A provider whose descriptor says
`opensInboundPorts` requires the operator's explicit acknowledgement
(`acknowledgedInboundPorts`); it is never a default a client gets by omission.

The edge is stack-scoped, not node-scoped. The tunnel used to live in
`node_network_config`, which created one Cloudflare tunnel per node; it is now a
cluster setting, and the old columns are gone.

## DNS and TLS

`lane-dns-plan.ts` derives the records per edge: wildcard `*.<domain>` for the
public lane, private A records pointing at mesh addresses (`100.88.0.0/16`), a
`manual` fallback with instructions when no DNS provider is configured. Edge DNS
converges on a schedule. Only Cloudflare has an adapter; Route53 and Google DNS
are listed in the form but unimplemented.

`.internal`, `.local`, `.lan`, `.home.arpa` and `.localhost` are deliberately
never published as public records.

ACME is Traefik's, only for the `direct` edge (HTTP-01, per-node `acme.json`,
per-host certificates). There is no wildcard or DNS-01 certificate, and the
ACME email must be set: the env default `admin@example.com` is rejected by
Let's Encrypt. A tunnel edge terminates TLS at Cloudflare.

## Files

| Concern | File |
|---|---|
| Lane + route contract | `packages/contracts/entities/src/entities/ingress/lanes.schema.ts` |
| Edge provider contract | `packages/contracts/entities/src/entities/ingress/edge-providers.schema.ts` |
| Edge provider registry + options validation | `apps/api/shared/src/core/modules/edge/edge-provider.registry.ts` |
| Built-in `direct` provider | `apps/api/shared/src/core/modules/edge/providers/direct.edge-provider.ts` |
| `cloudflare-tunnel` provider | `apps/api/services/fleet/src/modules/providers/edge/cloudflare-tunnel/` |
| Lane config builder (pure, tested) | `apps/api/shared/src/core/modules/platform-ingress/services/lane-traefik-config.ts` |
| Lanes setting | `apps/api/shared/src/core/modules/platform-ingress/services/ingress-lanes.service.ts` |
| Traefik supervisor (global, HTTP-provider polling) | `apps/api/shared/src/core/modules/supervisors/platform/traefik.supervisor.ts` |
| Connector supervisor | `apps/api/shared/src/core/modules/supervisors/platform/edge-connector.supervisor.ts` |
| Edge switch + DNS cleanup | `apps/api/services/fleet/src/modules/reachability/services/ingress-edge.service.ts` |
| Lane DNS plan | `apps/api/services/fleet/src/modules/reachability/services/lane-dns-plan.ts` |
| Edge/lanes API | `apps/api/services/fleet/src/modules/reachability/controllers/reachability.controller.ts` |
| Doors | `apps/mesh-agent/src/doors/` |
| DNS reconciler (10 min) | `apps/api/services/fleet/src/modules/reachability/reachability.module.ts` |
| Network UI (edge form from descriptors) | `apps/web/src/app/dashboard/network/` |

## Known gaps

- **`private` name resolution.** The door and entrypoint are real; there is no
  resolver for the private domain. Public A records point at mesh IPs, so callers
  must be mesh members (no CLI, so laptops cannot join).
- **Custom domains on a tunnel edge.** Only `*.<lane domain>` reaches the
  tunnel. A custom domain on another zone needs a manual ingress rule and DNS
  record.
- **`basePath` and non-primary mappings.** The lane router routes one primary
  host per deployment; `ruleSuffix` PathPrefix is not generated from mappings.
- **Per-mapping TLS.** `provisionTlsCertificate` requests the primary host's certificate
  through fleet's ACME DNS-01 issuance pipeline (or reuses an uploaded/issued active
  certificate), records its metadata as the Traefik SSL certificate row; fleet's renewal
  sweep renews active ACME certificates. Non-primary mappings and per-host `sslEnabled`
  on non-primary hosts remain uncovered.
- **Legacy compose profile.** `infra/docker/compose/common/traefik/docker-compose.config.yml`
  (`MANAGED_TRAEFIK_ENABLED=true`) still runs a single-entrypoint Traefik with the
  docker provider. It is used by `docker-compose.dev.yml` and
  `docker-compose.services.dev.yml`; it has no lane entrypoints and no HTTP
  provider, so none of the lane routing applies. Delete it or document the
  legacy use.
- **`autoProvisionRecords` / `wildcardSubdomains`** on `projects.network` are
  write-only.
- **Ingress node label** `deployer.ingress=true` is declared but not enforced;
  supervisors pass `placementConstraints: []`.
