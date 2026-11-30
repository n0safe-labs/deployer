# Hand verification — Fleet and Network

Browser run on `http://web.deployer.localhost` as `admin@admin.com`, one agent tab, single-node
swarm (`node-73e2fc05`, 30 containers on the engine, 24 images). Cases from `qa/USE-CASES.md`.
Verdicts: WORKS / PARTIAL (name the qualifier) / BROKEN / BLOCKED.

| id | verdict | evidence |
|---|---|---|
| FLEET-01 | WORKS | `/fleet` lists `node-73e2fc05` (Manager, This node, Accepts tasks, CPU 13%, No ceiling, last seen 4 s ago); presence radios count All 1 / Live 1. Header warns "1 of 1 managers reachable, majority 1". |
| FLEET-02 | WORKS | Node page: presence + last seen (49 s ago), reality-checked lifecycle (Activate/Promote/Delete disabled with reasons, "last manager"), live Usage (CPU 13%, memory 15%, 30 running containers) and Read-Resources bars. Caveat: same page says "No service is placed here" / "No task runs here" while 30 containers run. |
| FLEET-03 | BROKEN | `/fleet/containers` shows "No container matches" with All selected; `/api/fleet/containers` answers `{items:[],total:0,notChecked:[]}` although `docker ps` has 30 containers. The page also has no node filter at all (single-node assumption), so the "filters by node" half cannot be done. |
| FLEET-04 | BLOCKED | No container is listed, so there is no stop/start target. Only resources I create may be touched; nothing can be created through this UI. Blocked by FLEET-03. |
| FLEET-05 | PARTIAL (list only) | 24 images with real tags, sizes and digests, paginated; "Remove unused images" works. There is no pull control anywhere in the Fleet UI (`rg pull` finds only copy text), so "pull an image" is not offered. |
| FLEET-06 | BROKEN | `/fleet/volumes`: "Not checked: the volumes on this node", table empty; `/api/fleet/volumes` → `{items:[],total:null,notChecked:["volumes"]}`. No volume can be listed, hence none removed. Honest error banner, but the capability is dead. |
| FLEET-07 | PARTIAL (sample data) | 6 networks with driver/scope/subnet/attached and a topology graph; inspect sheet shows id, encryption, attachments with IPs, and "Cannot remove yet — disconnect the 3 attachments" with Remove disabled. Preview note: attachments are derived from the mocked Services list, engine inspect is not served by the BFF. Listed networks include fixtures (`deployer_edge`, `monitoring`, `shop`) that do not exist on the engine (`docker network ls` has `deployer-platform-overlay`, `cloudflare`, …). |
| FLEET-08 | PARTIAL (sample data) | Services table renders (edge-proxy, shop-api 4/4, …) with mode/replica/update/ports, plus an explicit Preview note: replica counts, update state and placement are simulated until the BFF serves cluster services. Not runtime tasks. |
| FLEET-09 | PARTIAL (sample data) | Stream + Pause + Export + type/node popovers work; selecting `node-73e2fc05` narrowed 69 rows to 35, all that node. Preview banner: "The events on this screen are sample data". Rows mix plausible live pulls with fixtures (`node-a/b/c`, `shop-*`). Popover checkboxes have no accessible name. |
| FLEET-10 | PARTIAL (empty) | `/fleet/activity` renders "No activity matches" with All + Any source; `/api/fleet/activity` → `{items:[],total:0}` while Events shows engine activity minutes old. Status/source filters and empty state are correct, but no operation could be shown. |
| FLEET-11 | BLOCKED | Admissions empty under every status (Waiting/Approved/Rejected/Cancelled/All). No dashboard path creates a capacity request, and creating one via API would fabricate state. Approve/deny sheets could not be exercised. |
| FLEET-12 | WORKS | Membership lists `node-73e2fc05` with mesh address `ws://192.168.1.27:3106/mesh/ws`, agent `deployer-svc-node-agent:dev`, replicas 2; node mesh address `10.88.140.15`, salt 0, attempts 1, state Admitted; join-token and guest tables with empty states. |
| NETWORK-01 | WORKS | Public lane card: `*.sebille.dev`, console `https://deployer.sebille.dev/web`, Through Cloudflare Tunnel ● Healthy, "Created at the provider", Tunnel `602a5748-…`, **Routes `*.sebille.dev → http://deployer-traefik:8002`**, Connections 1, Cloudflare status healthy. "Check public lane" performed a real fetch: "Reachable, status 200, 3589 ms". |
| NETWORK-02 | PARTIAL | Zones are read from the provider (sebille.dev platform zone, sebille.net, both Active, real NS). A "Create the zone and delegate it" action exists for a domain whose parent zone the account serves; current data has no such domain (the 5 unserved entries only offer "Check where it resolves"), so no zone could be created. |
| NETWORK-03 | WORKS | Added `A hand-verify-6.sebille.dev → 203.0.113.10` (unproxied) with the pre-write preview and toast "Added A hand-verify-6.sebille.dev"; count 2→3, A 0→1. Independently verified at the provider: `dig +short hand-verify-6.sebille.dev @1.1.1.1` → `203.0.113.10`. Record deleted afterwards and re-checked (now answers the `*.sebille.dev` wildcard). |
| NETWORK-04 | WORKS | Submitting name `bad name!` and value `300.300.300.300` was refused inline: "A name has no spaces", "An A record takes an IPv4 address, such as 203.0.113.10"; dialog stays open, nothing written. |
| NETWORK-05 | WORKS | Domains tab: 6 domains, 1 answered, 5 no-zone, 5 need action; sebille.dev "This account answers … Zone sebille.dev"; "Check again" on payments.example.com ran "Checking whether payments.example.com can be delegated" and returned "main has no zone for this name" — a real provider query, not a static badge. |
| NETWORK-06 | PARTIAL (sample data) | Certificates page: 0 issued, "Renew all" disabled, banner "Domains are real; certificates are sample data, so a renewal changes nothing." Real node facts (public address 86.208.253.190, HTTP-01/DNS-01 requirements) but no issuance path and no fixtures even. Not real ACME. |
| NETWORK-07 | WORKS | Tunnels tab lists 13 real tunnels (deployer-stack ● Healthy, 4 connections, Carries the public edge, id matching the `*.sebille.dev` CNAME, "In sync"; `agent-bot` Down). Created `hand-verify-6` → 14 tunnels → deleted it → 13, with a consequence-first confirm. |
| NETWORK-08 | PARTIAL (connect not exercised) | Provider list shows Cloudflare "main" ● Connected, "Token accepted, checked N seconds ago", capabilities, and live findings (tunnel agent-bot down, deployer-34e38c2d no connections, 13 tunnels 1 carries the lane). "Add provider" opens a 2-step picker (Cloudflare, zones/records, tunnels) but completing it needs a real API token I do not have. |
| NETWORK-09 | PARTIAL (guarded, not executed) | "Remove main?" asks to type the name and lists consequences, but says "Removing the account takes the public lane down" — it does not refuse. The refusal exists server-side: `cloudflare-app.service.ts` `deleteApp` returns FleetConflict "Cannot delete: the stack's public edge runs on this account…" when `accountsInUse(lanes)` includes the provider (spec: "refuses with a conflict while the public edge runs on the account"). I did not submit: a guard regression would delete the live token and take the lane down. |
| NETWORK-10 | BROKEN | Conflict is not reported. With a CNAME already on `agent.sebille.dev`, adding an A record there showed "Nothing answers at this name yet" and "Creates agent.sebille.dev → 203.0.113.99"; saving failed with alert "Couldn't save — Internal Server Error" (no name clash, no reason). |

## What is actually good here

The read side of Network is genuinely wired: zones, records, name servers, tunnel ids/health and
the public lane's route (`*.sebille.dev → http://deployer-traefik:8002`) are read live from the
connected Cloudflare account, "Check public lane" really fetches the console (200 in 3.6 s), and
DNS writes are real and verify out-of-band — a created A record answered at 1.1.1.1 within
seconds, with a sane pre-write preview, inline validation and destructive-confirm copy. Tunnels
are created and deleted at the provider. Fleet's node page is strong too: live CPU/memory,
presence, and lifecycle buttons that are disabled with the reason a change would be unsafe
("This is the last manager"). The Fleet defects are data plumbing, not design: the containers
endpoint returns `total:0` with no `notChecked` while 30 containers run, volumes honestly report
"not checked", and images have no pull. Several Fleet screens are Preview fixtures with the
sample-data caveat printed on the page — accurate labelling, but not operator data. The two
defects worth fixing first are the silently empty container list and a name conflict surfacing as
a raw `Internal Server Error`.

## Re-verified — Docker 29 nulls (2026-11-28)

`GET /api/fleet/containers` answered empty with 44 containers on the engine. Cause: Docker 29 sends
`NetworkSettings.Networks.*.Aliases: null`, which `Aliases: z.array(...)` rejected, so every summary
was dropped. Aliases now accept null (`dockerodeContainerListSchema`).

Volumes reported `notChecked: ["volumes"]` for the same reason: `Labels`, `Options` and `Warnings`
arrive as null. The schema now accepts null for all three.

Evidence: `/api/fleet/containers` → 44 total (32 running, 12 exited, `q=bff` → 1);
`/api/fleet/volumes` → 57 total, `notChecked: []`; both pages render their rows.

## Re-verified — image pull (2026-11-28)

`POST /fleet/images/pull` (BFF) → fleet `cluster.pullImage` → engine pull + inspect, operator-gated like
prune. The Images page has a “Pull image” sheet.

Evidence: pulling `hello-world:latest` from the page answered and the list then showed
`docker.io/hello-world:latest` (`GET /api/fleet/images?q=hello` → total 1).

## Re-verified — container actions and volume removal (2026-11-28)

Every container action answered `TypeError: containers.runAction is not a function`: the runtime module
bound `DockerContainers` with `useValue` (the class) instead of `useClass`. Fixed.

Docker 29 also answers `304 container already stopped` for stopping an exited container; the engine's
idempotency pattern only matched "not running". Both are accepted now.

Volume removal is new end to end: fleet `cluster.removeVolume` → engine `volumes.remove`, BFF
`POST /fleet/volumes/remove`, and a “Remove volume” row action. An in-use volume is refused by the
engine and the dialog says so.

Evidence: stop/start/remove of a probe container from the Containers row menu; the menu changed to
“Start container”/“Remove container” with the state. A probe volume disappeared from the list after
the confirm (`POST /fleet/volumes/remove` → 200, repeat → 200, in-use volume → engine refusal).
