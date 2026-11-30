# Hand verification — Services: create (CREATE-01 … 15)

Run by hand in Chrome at http://web.deployer.localhost as admin@admin.com,
project `hv-create` (`company/hv-create`, id 7529bed4-066d-43e6-9992-0f03894b0f87).
Every creation was reloaded and checked against `GET /api/services/<id>`.

| id | verdict | evidence |
|---|---|---|
| CREATE-01 | WORKS | Sheet What→Name→Components→Wiring; `hv-create-app` created, page `/services/325761dd-b179-4413-a38f-1e7a04992f10`; API `type: application`, `providerId: github`, `sourceUrl: …/N0SAFE/envcli`, `branch: main`. |
| CREATE-02 | WORKS | Same service opened by id after a hard reload; page shows Kind Application, Repository, Branch, Port, Health path, service id. |
| CREATE-03 | WORKS | Quick PostgreSQL → `hv-create-pg` (73fad898…), API `type: database`, `image: postgres:16-alpine`, port 5432, health `/health`. |
| CREATE-04 | WORKS | Quick Redis → `hv-create-redis` (7c83ecf9…), API `type: database`, `image: redis:7-alpine`, port 6379. |
| CREATE-05 | PARTIAL | Template catalog is client-side sample data (`domains/templates/mock-data`). `Next.js app` asked for a Repository URL, then created `hv-create-tpl` (4b0ea7fb…) — a plain app row with `sourceUrl` and `builderId: manual`. Version, Nixpacks/zero-downtime/backup promises are not stored anywhere. |
| CREATE-06 | PARTIAL | Stack "Web app, worker, cache and database" built 4 components (web→worker→cache→db) with 4 proposed links (REDIS_URL, DATABASE_URL) and correct port reach; manifest preview was coherent. But only the first component becomes the API row (`type: application`, portfolio_v3); components, links, ports live in `deployer:topology:v1:<projectId>` in localStorage — and after later creates the stack collapsed in that store from 4 components to a single seeded `main`. |
| CREATE-07 | WORKS | Application → Components → Image `nginx` tag `alpine`; `hv-create-image` (7e9deb12…), API `type: application`, `providerId: container-registry`, `image: nginx:alpine`. (Port stayed at the web default 3000, not 80.) |
| CREATE-08 | WORKS | Git provider listed the real account `deployer-4eyjvkbx`, 96 repositories with real default branches; branch list was fetched (main). `hv-create-git` (af0dc615…) API `providerId: github`, `sourceUrl: …/N0SAFE/grafana-mcp`, `branch: main`. Note: the Build tab it opens is explicitly labelled "Preview … build settings, cache and history are sample data", and `builderId` is stored as `manual` although the summary promised "Detect on the shared builder". |
| CREATE-09 | WORKS | Compose file → paste → "Read the file" → "Found 1 compose service in compose.yaml", `web (proxy) nginx:alpine · web 80`, selectable checkbox. |
| CREATE-10 | WORKS | Two-service file (web + db) parsed; unchecking db changed the action to "Use 1 component as one service"; created `hv-create-compose-subset` (67d0b8d8…) with only the web component (image nginx:alpine, port 80 taken from the file). |
| CREATE-11 | PARTIAL | Repository mode really read the repo through the GitHub App: it listed 6 compose files, read `docker-compose.api.prod.yml`, found 3 services and declared `api-prod → api-db-prod (DATABASE_URL), api-prod → api-cache-prod (REDIS_URL)` plus a "no port" warning. But the created service's API row is only the first component (`52bd6937…`, `type: database`, postgres:16-alpine); the other components, the compose snapshot and its review state exist only in the browser. |
| CREATE-12 | PARTIAL | In `company/hv-create-noproj` (plain group, no project) the sheet switches to "Create as draft" and warns drafts are kept in this browser; the service was written only to `deployer:service-drafts:v1` (`unmet: ["group.backed"]`) — no API row. Server-side drafts do exist (a stack saved as draft over a missing domain), but a browser-only draft's own page returns "Redirecting to sign in" → `/signin`. |
| CREATE-13 | BLOCKED | Finishing a draft needs either a verified domain (real DNS TXT verification, no DNS control here) or a project behind the browser-only group (a group cannot be given a project after creation, and there is no move-into-project action for a draft). The one draft whose page opens (missing domain) cannot get past "Set the domain"; the browser-local draft's page redirects to `/signin`. |
| CREATE-14 | WORKS | Reusing `hv-create-pg` in `hv-create` shows "Something with this name already exists in this group."; `Create now` and `Customise components` are both disabled, and toggling to another group re-enables them. |
| CREATE-15 | PARTIAL | There is no preview-only group: group Previews is a defaults panel ("Previews are on / Set here", baseline, TTL, access). Turning it on and creating `hv-create-prevgrp-pg` (27b7119b…) produced an ordinary production service; the page notes previews borrow production read-only — nothing about the service or group is preview-only. |

## What is actually good here

The create sheet is a genuinely good operator flow: four short steps, "What" is a set of
concrete starting points rather than a form, and the Components step is honest — it names
exactly what is missing ("The service needs a repository, like acme/api") instead of
silently accepting a half-configured service, while still letting you push on. The git and
compose paths are real, not mocked: 96 live repositories with their default branches, real
branch lists, and the repository compose import reads actual files through the GitHub App and
reconstructs services, images, ports and the declared `DATABASE_URL`/`REDIS_URL` wiring.
Proposals are diff-able before commit (the subset checkboxes, the generated manifest), ports
carry an exposure per port instead of one global switch, and duplicate names are refused with
a clear sentence. The uneven part is persistence: the moment a service needs more than one
component, or a template/stack/compose import, the model is browser-local (`topology` +
`service-drafts` localStorage) and the API keeps only a single flat row — which is also where
the stack's components were silently lost after later creates. Secondary polish bugs seen
along the way: the owner is rendered as a raw user id (`Iy5FurkbKVhyFWJLANEbgPLPWlm3OvB9`),
the group "Uses" chip alternates between the GitHub account and `reg-ghcr`, image services
default to port 3000, and a service page for a browser-only draft bounces to `/signin`.
