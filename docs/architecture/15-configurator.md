# 15 — Configurator: hosted UI, local orchestrator

> **Status:** canonical target — corrects the tunnel/versioning model in
> [03](./03-configurator-protocol.md) §3.11.
> **Answers:** where each piece of the wizard runs, what crosses the relay, and
> what the hosted side is allowed to touch.

## 15.1 The split

The orchestrator runs on the **user's machine**. Only the wizard UI and the
session relay are hosted; that line is the whole design.

| Piece | Runs on | Reaches |
|---|---|---|
| wizard UI | CDN (immutable static build) | the relay, over WSS |
| session relay | hosted infrastructure | the browser and the CLI, nothing else |
| CLI | user's machine | the relay (outbound) and `localhost:3100` |
| orchestrator | user's machine | `node_config`, Docker, the node's services |

The hosted side **never** reaches `/orchestrator/*`. The relay has no route to
the node, no platform credential, and no reason to know the orchestrator exists.
The orchestrator's port `3100` is internal: compose gives it a network, not a
published host port.

## 15.2 Topology

```text
        browser                 hosted                    user's machine
           │                      │                            │
           │ GET v34-1…/s/ABC     │                            │
           ├─────────────────────►│ CDN: static wizard build   │
           │ WSS /ws/ABC          │                            │
           ├─────────────────────►│◄───────────────────────────┤
           │  browser secret      │  outbound WSS only         │
           │  commands / events   │  (CLI dials the relay)     │
           ├─────────────────────►├───────────────────────────►│ CLI
           │◄─────────────────────┤◄───────────────────────────┤  │
           │                      │                            │  ▼ localhost:3100
           │                      │                            │  ▼ orchestrator
           │                      │                            │  ▼ Docker
```

Three invariants:

1. **No inbound connection to the node.** The CLI dials out; a node behind NAT
   needs no port forward.
2. **The relay is version-neutral.** It routes protocol messages; it does not
   know what a domain is.
3. **One relay serves every UI version.** Static artifacts are per version; the
   relay is not.

## 15.3 Session lifecycle

```text
created → cli-connected → browser-paired → active → implementing → complete
any state → expired
```

| State | Means |
|---|---|
| `created` | the CLI asked for a session; UI URL and tunnel URL issued |
| `cli-connected` | the CLI's outbound WSS is attached |
| `browser-paired` | the pairing code (or fragment secret) was accepted |
| `active` | both sides present; commands and events flow |
| `implementing` | one `implementation.*` operation is running |
| `complete` | configuration applied and acknowledged |
| `expired` | TTL passed, session was cancelled, or the CLI went away past the idle limit |

Sessions have a short **idle timeout** and an **absolute maximum lifetime**. A
browser or CLI socket dropping does not destroy the session; the reconnect
reuses it until expiry. Expiry closes HTTP/WS with a typed reason.

## 15.4 Pairing and credentials

- The pairing code is **single-use**, short-lived, and rate-limited on failure.
- The browser secret travels in the URL **fragment** (`#pair=…`), never as a query
  parameter, and is stripped before the first request — so it does not reach
  relay logs or `Referer` headers.
- The CLI credential is separate, scoped to one session, and grants no access to
  other sessions or to the platform API.
- `sessionId` is high-entropy but is not a credential on its own.

## 15.5 Capabilities

The relay forwards a closed set, not a tunnel:

| Allowed | Examples |
|---|---|
| `configuration.*` | `configuration.update`, `configuration.validate` |
| `implementation.*` | `implementation.start`, `implementation.progress`, `implementation.completed` |

There is **no arbitrary TCP**, no shell, no filesystem API, and no generic
`exec`. A frame outside the protocol schema is rejected on both ends; the relay
validates shape and routes, and never executes or interprets a payload.

## 15.6 Versions

Three versions, never collapsed:

| Version | Example | Where it lives |
|---|---|---|
| deployment / build | `34.2.7` | what the operator runs |
| UI version | `34-1` | hostname/path of the static build (`v34-1.config.example.com/s/ABC`) |
| protocol version | `PROTOCOL_VERSION` | the message contract between UI and CLI |

- UI releases are **immutable static artifacts**. A version is published once and
  never rewritten in place.
- A UI version maps to a protocol version; several UI versions may share one
  protocol version.
- The relay rejects a session whose protocol version it does not support. The UI
  must never silently talk to an incompatible node.
- **Artifact storage is disposable; release metadata is durable.** The version
  list, commit, protocol version and integrity hash are the record.

### Build-on-demand is not implemented, and not needed yet

There is no on-demand registry and no garbage collector; artifacts stay in object
storage indefinitely. 500 versions × 15 MB ≈ 7.5 GB ≈ **$0.11/month** at typical
object-storage pricing, so a rebuild service and a GC would add two moving parts
that can fail during onboarding to save eleven cents.

It is the fallback only when a release must be reproducible **after** its artifact
was deleted: the durable metadata is then the input to a rebuild.

## 15.7 Secrets in form fields

TLS terminates at the relay. The relay can therefore read every application
frame, so **TLS alone does not protect a credential from the relay**. For any
field that is a credential (database password, API token, private key):

1. **prompt locally** — the CLI asks for it on the operator's terminal, so it
   never enters the browser or the relay; or
2. **encrypt to the CLI** — the CLI publishes an ephemeral public key at pairing
   and the UI seals the field to it. The relay sees ciphertext only.

A credential is never included in an event, a snapshot, a log line, or a
`configuration.update` in clear text. Non-secret fields (hostnames, sizes,
provider names) travel normally over the TLS hop.

## 15.8 Protocol of record

`@deployer/configurator-protocol` is the source of truth for the wire:
`commands`, `events`, `Channel` and `PROTOCOL_VERSION`. Both the UI and the CLI
import it; the relay validates against it without interpreting it. The message
shapes remain those in [03](./03-configurator-protocol.md) §3.5.

## 15.9 What "setup" is, and what it is not

`apps/setup` is the wizard's **presentation**: static/SSR views, the form, and a
session client. It holds no state and performs no work. Every decision — is this
node configured, is the form valid, which cluster, which database, when to
provision, when to retarget the ingress, when to withdraw — belongs to the
orchestrator and is read back as a session snapshot plus events.

| Concern | Owner |
|---|---|
| render the form, submit it, show progress | setup |
| validate, persist, provision, advance phases | orchestrator |
| decide that setup is done and withdraw it | orchestrator |
| Docker, swarm, ingress, migrations | orchestrator |

Locally, setup runs as a compose container with the same restricted permissions
as the hosted build: no Docker socket, no volumes, no `node_config`, no ingress
files — enforced by every compose profile, not by convention. It is withdrawn,
not stopped by hand: the gate refuses `setup` from `ready` on
(`already-configured`) and the process exits 0. The only difference between the
two deployments is transport — the compose network locally, the relay in the
cloud. The hostname outlives the process: the orchestrator rewrites
`setup.<host>` to the API's done page, so a bookmark still answers.

Transport is deliberately not part of the UI: the orchestrator serves its session
over localhost HTTP (snapshot, apply, SSE events), the CLI adapts that to the
configurator `Channel` over its outbound WSS, and the relay forwards frames
without interpreting them. A UI that spoke only WebSocket to the relay and a UI
proxied to localhost therefore run the same code.

## See also

- [03 — Configurator protocol](./03-configurator-protocol.md) — messages,
  revisions, delivery guarantees.
- [14 — The boot orchestrator](./14-orchestrator.md) — the local process the CLI
  drives.
