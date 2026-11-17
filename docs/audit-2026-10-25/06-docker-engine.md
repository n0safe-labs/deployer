# 06 — Docker / node engine

Paths are relative to `apps/web/src/`. Scope: `app/dashboard/docker/**`,
`components/atomics/**` as used by logs/shell, and the shared
`status` / `PageStates` / `Skeletons` / `SectionNav` primitives as used here.

## Scorecard

| Dimension | Score | One line |
|---|---|---|
| Hierarchy | 3 | The header, the mismatch alert and the tables read in the right order, but the primary CTAs on Containers and Images do not do what they say. |
| Consistency | 2 | The section re-implements the tab strip, ships two different log viewers, and uses two different action sets for the same container. |
| Density | 3 | Tables are compact and paged; the log page adds a target line, a banner, a toolbar and a related-links row for one stream. |
| States | 3 | Loading/empty/error are covered and node-named; long operations are the weak spot (synthetic progress, false success). |
| Access | 3 | Status is icon + text, sortable heads carry `aria-sort`, confirmations are real dialogs; the terminal is keyboard-hostile. |
| Copy | 2 | Confirmation copy is excellent; "Create", "Pull", "Remove", "queued" and "Refreshing" describe operations that do not happen. |

## What already works

- Every page carries the same `DockerPageHeader` with a `Node · <name>` chip, and
  `DockerScopeNotice` (`_components/docker-node-context.tsx:57-77`) states the
  node-scope limitation instead of silently showing another node's engine.
- Destructive confirmations name the object, state the consequence, repeat the
  verb on the button, and warn when a container is deployment-managed
  (`containers/_components/containers-action-confirm.tsx:32-53`).
- Figures sit next to the table they explain (`StatStrip`, `containers-view.tsx:325-375`),
  not in a top KPI grid; the overview is a 12-row projection with an
  "All containers" link (`docker-view.tsx:263-341`).
- The logs page discloses its buffer ("keeps the latest 1,500"), keeps buffered
  lines while the stream is down, and offers follow/pause with an exact
  "N new lines" count (`logs/_components/logs-viewer.tsx:88-102`).
- Networks, volumes and activity all ride the layout's single runtime event
  stream (`networks-view.tsx:55-64`, `volumes-view.tsx:58-67`) instead of opening
  a second connection each.
- The pull/scan stage machine blocks creation on critical/high findings and says
  so in the footer (`_components/docker-create-container-modal.tsx:76-79,163-168`).

## Findings

| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
|---|---|---|---|---|---|---|---|
| D-01 | **S1** | Containers → Create | `_components/create-container-modal/use-create-container-submit.ts:41-44,62-68`; `containers/containers-view.tsx:387-396` | The create flow never calls the API. It builds a payload, calls `onCreated`, closes, and the page toasts `Container <name> created` with a pull/scan summary. The file even documents it: "the engine has no create-container contract yet". | The operator believes a container was created. A subsequent deploy or debugging session starts from a container that does not exist, and nothing in the UI ever contradicts the toast. | Disable the primary CTA (and the empty-state "Create container") until `docker.containers.create` exists, with "Not available yet — use `docker run` on the node" copy; keep the form behind a preview-only label. | S |
| D-02 | **S1** | Images → Pull / Remove / Tag / Push / Export | `_components/docker-image-detail-modal.tsx:185-190,333-344`; `_components/create-container-modal/use-pull-scan-flow.ts:237-241`; `images/images-view.tsx:363-366` | Every image action is local state: `queueImageOp` sets a notice and fires `toast.success('<op> queued')`, nothing is queued. The "Pull" stage cannot pull — with no catalog hit it fails with "Pull API wiring is not available from this modal", and with a hit it fakes `10% → 35% → 100%` and inspects the existing image. Meanwhile the page footer admits removal "is not available from the dashboard yet" and the header description says removing "frees disk space". | Three contradictory stories on one screen, and two destructive-looking buttons (Remove image, Pull image) that report success without an effect. The operator cannot free disk space, cannot pull a missing image, and is told both worked. | Remove the actions until endpoints exist; keep Remove/Pull/Tag/Push/Export out of the toolbar, or render them disabled with a single "not available yet" tooltip. Do not synthesise pull progress from inspect calls. | M |
| D-03 | **S2** | Tab strip | `_components/docker-section-tabs.tsx:19-28,55-56` | The Overview href `/dashboard/docker` is a prefix of every sibling, and the active test is `pathname === href \|\| pathname.startsWith(href + \'/\')` with no `exact` flag. On any sub-page two tabs carry `aria-current="page"`. | The strip says you are in two places at once; with `aria-current` doubled, AT users hear the same ambiguity. It also makes the section feel unfamiliar on every visit. | Match the overview tab exactly (`pathname === href`) and prefix-match the rest — the same rule `components/dashboard/SectionNav.tsx:53-56` already encodes via `exact`. | S |
| D-04 | **S2** | Page chrome / PPR | `layout.tsx:24-34,49-59`; `_components/docker-section-tabs.tsx:38-44`; `_components/docker-section-header.tsx:1-3,75-83` | The only `h1` and the only tab strip live in client components that read `usePathname`, behind `fallback={null}` and a nested `fallback={null}`. If they suspend, the docker shell renders no title and no navigation. The `DockerTabsSkeleton` in the layout can never render, because the inner Suspense catches first. | The streamed shell for all eight routes is a bare content block; `/dashboard/docker/*` is the only section in the app with no server-painted page header, and the skeleton is dead code. `[runtime]` for whether `usePathname` actually suspends in 16.4.6. | Render a static `PageHeader` per route from the server layout (or move the header into each `page.tsx` with `PageFrame`), and pass the active tab down as a prop; drop one of the two Suspense boundaries. | M |
| D-05 | **S2** | Logs → deep links | `logs/_components/logs-workspace.tsx:44-61`; `containers/_components/container-row-actions.tsx:50-70`; `logs/logs-view.tsx:20-44` | The selected container is `useState` with no URL key, and nothing on the page reads search params. "Logs" in the containers table opens the modal, not `/docker/logs`. After a reload, `/docker/logs` silently picks "first running container", and it may not be the one you were reading. | You cannot send a colleague a log view, cannot bookmark one, and after a reload you may read the wrong container's output — read as "this service is quiet" instead of "wrong target". `[runtime]` the silent switch is the worst part. | `?container=<id>` synced through `useSafeQueryParamStatesFromZod`, default only when absent; point the row's Logs button at `AuthDashboardDockerLogs.Link` with that param (keep the modal for in-table inspection). | S |
| D-06 | **S2** | Logs → two viewers | `logs/_components/logs-viewer.tsx:16-105` + `logs/_lib/prepare-lines.ts` vs `components/atomics/organisms/logs/logs-viewer.tsx:99-277` + `containers/_components/container-detail-modal/logs-tab/index.tsx:90-133` | Two log viewers with disjoint feature sets. The page one has ANSI parsing, match highlighting, timestamp toggle, download, copy, follow. The modal one has line filtering, a time range and history paging. Neither has the other's features; the colour palettes differ too (`text-emerald-400` vs token classes). | Opening "Logs" from a row gives the weaker viewer, so the operator's tool changes depending on where they clicked. Whoever adds a feature has to add it twice. | Keep one log surface: modal logs tab reuses the page's viewer (or a shared organism) and only injects the time-range control; both pages then share the search/download/follow behaviour. | L |
| D-07 | **S2** | Logs → levels and search | `logs/_components/logs-toolbar.tsx:31-51,102-128`; `logs/_lib/prepare-lines.ts:42-59` | `LogLineProjection.status` carries the level and the modal prints it, but the logs page has no level filter — only "Container" and "Show" selects plus a free-text search. Search removes non-matching lines entirely instead of highlighting them in place, so the surrounding lines that explain an error vanish. | Triaging an incident means scrolling for `ERROR` by eye, then losing the stack trace context as soon as you search for a word. | Add an "All levels / error / warn / info" select over `line.status`; in the viewer, highlight matches and keep the other lines dimmed (or offer a "only matches" toggle) — the highlight plumbing already exists in `logs/_lib/highlight.ts`. | M |
| D-08 | **S2** | Logs → performance | `_hooks/use-container-logs.ts:27-29,53`; `components/atomics/organisms/logs/logs-viewer.tsx:252-258`; `logs/_hooks/use-container-stream-logs.ts:166-174` | The modal buffer allows 20,000 entries (`LIVE_LOG_LIMIT`) and renders every filtered line as a `div`, unvirtualised, while polling the stream every 400 ms. The page viewer caps at 1,500 and also renders every row. `prepareLine` memoises per line but the render tree is rebuilt per chunk. | A noisy container turns the modal into a jank source: scroll, search and typing stall, which is exactly when the operator is reading a crash loop. `[runtime]` | Virtualise the viewport (or render a window around the follow anchor), lower the modal cap to the page's 1,500, and derive `lines` once per payload rather than per chunk. | M |
| D-09 | **S2** | Shell / terminal | `components/atomics/organisms/terminal/terminal-viewer.tsx:412-433`; `_utils/container-terminal.ts:69-75`; `_hooks/use-container-terminal.ts:72-87` | The "shell" is a single-line `Input` + Send, so there is no history (↑), no tab completion, no multi-line paste (browsers strip newlines in `<input>`), no resize channel, and only one control byte (Ctrl+C). `resolveTerminalConnectionState` reports `connected` whenever a session object exists, even if the stream errored or never delivered output. | Any command needing a TTY (`vim`, `top`, `psql`, an installer prompt) is unusable, and the badge says "Connected" while output is dead — the operator debugs a silent terminal instead of a broken stream. | Move to a real xterm-style surface: `onData` per keystroke, history ring, `resize` event when endpoints allow, textarea/paste handling. Until then, label it "command runner", derive the badge from stream state + last chunk age, and add Ctrl+D. | L |
| D-10 | **S2** | Images → refresh | `images/images-view.tsx:193-197` | `refresh()` fires both refetches and immediately `toast.success('Refreshing image inventory')` — before either resolves, and with no catch. Containers, networks and volumes all avoid this by flipping the button to "Refreshing…". | Success is announced for a refresh that may fail; the next thing the operator sees is a stale list with a green toast above it. | Drop the toast and use the existing `isRefreshing` spinner/label; on error, let `DockerEngineError` render. | S |
| D-11 | **S3** | Colour tokens | `logs/_components/logs-viewer.tsx:42,49,83`; `components/atomics/organisms/terminal/terminal-viewer.tsx:50-73,235,426`; `containers/_components/container-detail-modal/logs-tab/index.tsx:96-105`; `_components/docker-image-pull-progress-panel.tsx:80-91,163,272-278` | The log/terminal/pull surfaces hard-code palette steps and hexes (`bg-[#070b14]`, `text-slate-200`, `text-emerald-400`, `text-sky-500`, `from-sky-500 via-indigo-500`, a hand-written ANSI palette). | These surfaces do not follow the theme, drift from the `--status-*` vocabulary the rest of the section uses, and each fix has to be repeated per file. Contrast is untested in both themes. | Add a small `--console-*` token group (`bg`, `fg`, `stderr`, `level-error/warn/info`, `accent`) and mount the ANSI palette off it; measured once, applied everywhere. | M |
| D-12 | **S3** | Networks → "in use" | `networks/_utils/networks.ts:26,45-48`; `networks/_components/networks-table.tsx:126-134` | The "Unused" view is `containerIds.length === 0`, which includes `bridge`, `host` and `none` — three networks that can never be removed. In-use is a bare right-aligned number; the volumes table shows the same fact as a badge with a tooltip. | The screen that should answer "what can I clean up?" is dominated by three permanent rows, and the one that should answer "what is this attached to?" gives a number with no names. | Exclude built-ins from the unused view (or group them under a "built-in" heading) and reuse the volumes pattern: a badge for in-use plus the attached container names in the detail modal. | S |
| D-13 | **S3** | Container modal → idle polling | `_hooks/use-container-logs.ts:71-79,53` | `streamOptions.enabled` depends only on `streamingEnabled`, not on `activeTab`; the interval merely relaxes to 2 s. Every open detail modal therefore polls that container's logs forever, including while the operator sits on Overview, Layers or Config. | N containers inspected in a session means N background log polls competing with the inspect/metric streams, for data nobody is looking at. | Gate `enabled` on `activeTab === 'logs'` (the snapshot query already does) and keep the buffer so switching back is instant. | S |
| D-14 | **S3** | Copy duplication | `docker-view.tsx:208-223` vs `_components/docker-section-header.tsx:69-73`; `images/images-view.tsx:363-366` vs header `:38-42`; `networks/networks-view.tsx:224-228`, `volumes/volumes-view.tsx:232-241` | The header already explains the engine-vs-cluster-vs-projects split, the page repeats it as a paragraph, and the images/networks/volumes footers repeat "not available here yet" in different words in two places. | The first screenful spends a paragraph on orientation the header just gave, and the repeated disclaimers read as ad-hoc rather than as a policy. | Keep orientation in `PageHeader.description` only; replace the footer sentences with one consistent disabled-action hint next to the disabled control. | S |
| D-15 | **S3** | Activity → selection | `activity/activity-view.tsx:35,84-93`; `activity/_components/activity-table.tsx:58-77` | The selected event lives in `useState`, and its detail panel renders above the table, inserting ~200px between the filters and the row you just clicked. | Selecting a row scrolls the row you clicked off-screen and the selection dies on reload. Comparing two events is a click-scroll-click loop. | Move the detail into a side panel or the table's expanded row, and mirror the id in `?event=`. | M |
| D-16 | **S3** | Titles | `layout.tsx:12-15` | One `metadata.title = 'Docker'` for the layout; no page-level metadata, and the pages are client components. | Every docker tab reads "Docker", so two open tabs (containers + logs) are indistinguishable in the tab bar or history. | Export `metadata` from each route's `layout.tsx` (they already exist and are server files), e.g. "Containers · Docker". | S |
| D-17 | **S3** | Tab strip vs SectionNav | `_components/docker-section-tabs.tsx` vs `components/dashboard/SectionNav.tsx:36-78`; `layout.tsx:51-58` | Docker hand-rolls a pill strip with no icons, no `exact` support (see D-03) and a fixed 6-item skeleton for 8 tabs, while `SectionNav` — used by Network, Nodes, Settings — provides underline tabs, icons, `exact`, `visible` and `badge`, and route-component links. On narrow screens 8 pills scroll with no affordance that more exist. | The docker section navigates differently from every other section, and a shared fix (badge for pending work, hidden admin entries) cannot reach it. | Adopt `SectionNav` here with `exact` on Overview; it removes D-03 and the skeleton mismatch in one change. | S |
| D-18 | **S3** | Container actions → two surfaces | `containers/_components/container-row-actions.tsx:88-122` vs `_components/container-detail-modal/container-quick-actions.tsx:37-83` | The table menu offers Start/Stop/Restart/Remove; the modal offers Start/Stop/Restart/Pause/Unpause/Kill/Remove. Neither is a superset of the other, and only the modal can Pause or Kill. | An operator who learned the table menu cannot pause a container, and the two surfaces teach different vocabularies for the same object. | Drive both from one `CONTAINER_ACTIONS` table with per-surface filtering; add Pause/Unpause/Kill to the row menu (it already has the confirmation paths). | S |

## Systemic issues

1. **Operations that report success without an effect** (D-01, D-02, D-10).
   `use-create-container-submit.ts`, `docker-image-detail-modal.tsx` (`queueImageOp`)
   and the synthetic `pullProgress` in `use-pull-scan-flow.ts` all treat a local
   state change as a completed operation, and the surrounding UI (`toast.success`,
   "queued", "Refreshing") confirms it. The common fix is a rule, not a patch:
   *a mutation toasts only from `onSuccess`; anything without an endpoint renders
   disabled with "not available yet"*. The same three files also carry the
   contradictory "removal frees disk space" / "removal is not available" pair.
2. **Two log surfaces, two terminal stories** (D-06, D-09, D-11, D-13).
   `logs/` owns a bespoke page-level viewer; `components/atomics/organisms/logs/`
   owns a second one for the modal; `components/atomics/organisms/terminal/`
   builds on the atomics one. Each has its own palette, caps, follow logic and
   search semantics. One organism with adapter props (already the documented
   pattern in `components/atomics/README.md`) and one `--console-*` token group
   would delete a few hundred lines and make D-06/D-08/D-11 single fixes.
3. **Section chrome lives on the wrong side of the PPR boundary** (D-04, D-16, D-17).
   `layout.tsx` is the only place a docker page gets a title or navigation, and it
   gets both from client hooks. Moving title/description into per-route server
   layouts (metadata + a static `PageHeader`) and adopting `SectionNav` fixes the
   missing shell, the tab bug and the duplicated tab code together.
4. **Node scope is handled well, but only where there is chrome** (no finding —
   noted so it is preserved). `DockerPageHeader` + `DockerScopeNotice` +
   `DockerEngineError` all name the node; `logs/_components/logs-banners.tsx:22-56`
   is the model. Any new docker surface must take `useDockerNode()` with it.

## Quick wins

1. `docker-section-tabs.tsx:55-56` — add `exact` for Overview. One line; removes a false "you are here".
2. `containers-view.tsx:390-395` / `images-view.tsx:397-404` — replace the create toast with an explicit "not available yet" and disable the CTA. Stops a false success.
3. `docker-image-detail-modal.tsx:185-190` — delete `queueImageOp`'s success toast (or the buttons) until endpoints exist.
4. `images-view.tsx:196` — delete the pre-flight success toast; the button already shows "Refreshing…".
5. `use-container-logs.ts:79` — add `activeTab === 'logs'` to `enabled`; removes a background poll per open modal.

## Open questions

- Are create-container, pull, remove, tag, push and export deliberately parked behind the API work? If so, is a disabled control with "not available yet" acceptable in this console, or should the flows be hidden entirely?
- Should `/dashboard/docker/logs` be the canonical log surface (with the modal delegating to it via `?container=`), or is the modal expected to stay fully featured for triage from a table row?
- Is a TTY-backed terminal (resize + per-keystroke input) on the roadmap, or is the command-runner model intentional? The current header copy ("run a shell inside a container") promises the former.
- Is the node picker ever going to address a remote engine? Today the picker can only warn (D-04's sibling behaviour in `docker-node-context.tsx:57-77`); if not, the picker should be locked to the local node while inside `/dashboard/docker`.
