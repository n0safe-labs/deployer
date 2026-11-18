# 20 — Logs & activity

Scope: every surface that streams text or records an event — five log viewers and
one event table. Evidence: `docker/logs/**` (viewer 105, toolbar 184, workspace 155,
parser lib ~700), `docker/activity/**` (~1,480), `use-container-logs.ts`
(`LIVE_LOG_LIMIT = 20_000`), `atomics/organisms/logs/logs-viewer.tsx` (277),
`[serviceId]/logs/**` (output 532, run viewer 304, events 552), wave-1 `06`/`09`,
wave-2 `42`.

## Verdict

The Docker log page is the only one that behaves like a log tool: ANSI parsing,
match counts, highlight ranges, follow with an exact "N new lines", wrap,
timestamps, copy, download, clear, a named target line and a buffer disclosure.
Everything else is a weaker copy. `D-06` said "two log viewers"; there are five.
The fix is to delete five and keep one console with source adapters — activity is a
different object and must stop borrowing "log".

## 1. Modern direction — an instrument console, not a black box

The console is the one legitimate dark inset in the product, and should read as an
instrument: hairline structure, restrained level colour, a fixed gutter.

- **Tokens.** One `--console-*` group (`bg`, `fg`, `dim`, `rule`, `accent`,
  `level-error/warn/info/debug`, `match`, `match-current`), defined once for light
  and dark; ANSI 16 maps onto it. Today `bg-[#070b14]`, `text-slate-200`,
  `text-emerald-400`, `text-red-300` and `text-amber-300` are pasted across six
  files (`D-11`); deleting that duplication is the whole visual fix.
- **Typography.** Mono 13px / 20px, timestamps tabular in a 92px gutter, an 8-char
  level chip, message last. Level is a 2px stripe plus a text token, never a fill —
  the text-only `LEVEL_CLASS` maps are the right instinct.
- **Density.** Two toolbar rows: target + follow/pause + line count + "N new lines";
  then search + level chips with counts + wrap/timestamps + saved search +
  copy/download overflow. One row above 1280px. Today two rows, a target line and a
  "Related:" row carry one stream.
- **Motion.** New lines never animate; only the "N new lines" pill fades (120ms).
  Per-line fade on a 50-line/s stream is a jank source, not polish (slice 03).
- **Search is highlight-first.** Non-matching lines stay visible and dimmed; an
  explicit "only matches" toggle removes them. The Docker page highlights *and*
  filters at once (`prepare-lines.ts:42-59`), so the stack trace around an error
  disappears when you search for it; the service and modal viewers filter with no
  highlight at all (`D-07`).
- **Keyboard and mobile.** `/` search, `n`/`N` match, `f` follow, `w` wrap, `g`/`G`
  ends, `Esc` clear; `aria-live="off"`, one announcement per state change. Phones
  get a full-height console, toolbar collapsed to search + levels + follow,
  copy/download in an overflow menu, no page-level scroll (section 10).

## 2. Page organisation — four mounts, one component

Target: `LogConsole` plus `useLogSource()` adapters over one line DTO — `{ id, at,
level, source, phase?, text, ansi? }` — fed by container stream, deployment
history+stream, or engine event log.

| Mount | Route | Job | Adapter |
|---|---|---|---|
| Engine logs | `/docker/logs` | Read a container's output | container stream (`?container=`) |
| Run logs | `/deployments/[deploymentId]` | Read what a run did | `getLogs` pages + `deployment.stream` |
| Service logs | `/projects/[p]/services/[s]?tab=Logs` | Read a replica's output | container stream, service-scoped |
| Container tab | `/docker/containers/[id]?tab=logs` | Inspect without leaving the table | same as engine logs |

- `/docker/logs` stays canonical and moves its state into the URL: `container`, `q`,
  `levels`, `since`/`until`, `follow`, `wrap`, `time`. Today all of it is `useState`
  and the target silently falls back to "first running container" on reload
  (`D-05`) — a wrong quiet container reads as a quiet service.
- The service Logs tab keeps one source and one target select, and no Events tab:
  the platform status timeline is run data owned by `/deployments` (`42`); the
  deployment-log source moves to the run detail, where the run id is in the URL.
- The container tab mounts the console and passes its range as a filter; "open in
  console" deep-links `?container=&since=`. The 20,000-line buffer drops to the cap.
- `/docker/activity` stays engine events with selection in `?event=` and a side
  sheet — today the detail sits above the table and pushes the clicked row
  off-screen (`D-15`).
- `/operations/audit` stays raw and immutable but adopts the same `EventTable` in
  an audit variant. The dashboard's "What changed" stays five deployment rows
  (`changed-feed.tsx:26`).

### Logs vs activity — the boundary

| Producer | Shape | Owner | Read pattern |
|---|---|---|---|
| Container stdout/stderr | unbounded line stream, `level` | `/docker/logs`, container tab | search, levels, follow, time window |
| Deployment run output | line stream bound to a run id, finite, phased | `/deployments/[id]` | timeline + finality |
| Engine events | discrete, `severity`/`status`, object refs | `/docker/activity` | table, kind/severity filters |
| Provider events (DNS/edge/Git sync, OAuth) | discrete, object-scoped | `/network/dns?tab=providers`, provider row history | last-N inline, no page |
| Platform events (identity, config, approvals) | discrete, immutable | `/operations/audit` | audit filters, export |
| Deployments | a recorded run, not an event | `/deployments`, dashboard 5-row feed | runs list |

An event is never a log line and a log is never an event; no page renders both
except through a link. "Activity" never names a log surface — today it names three
(`S8-17`). `Activity` means engine events, `Audit` means platform events, the rest
is `Logs` or `Run`.

## 3. Destructive actions

| Delete | Why / evidence | Replaced by |
|---|---|---|
| `docker/logs/_components/{logs-viewer,logs-toolbar,logs-workspace,log-line-row,ansi-text}.tsx` | Bespoke page console: no levels, no virtualisation, target not in URL | `LogConsole` + `LogToolbar` in `components/console/` |
| `components/atomics/organisms/logs/logs-viewer.tsx` + `atoms/logs/logs-search-input.tsx` | Second viewer: filters instead of highlighting, own palette, 20k feed | the same console |
| `[serviceId]/logs/_components/{service-output-tab,deployment-logs-viewer,service-events-tab,replica-sidebar}.tsx` (532/304/552/115) | Three more viewers and three toolbars; run logs rendered inside the service page; Events tab that `REDESIGN` deletes | console + run detail |
| `docker/activity/_components/{activity-table,activity-toolbar,activity-detail}.tsx` | Table, detail and toolbar fused to one source; selection above the table | `EventTable` + `EventDetail` sheet |
| Three `LEVEL_CLASS` maps, six hard-coded palettes, the "Related: Activity/Deployment logs" row, 1,500 / 20,000 / 500 magic caps | One fact defined three to six ways; two links that duplicate the toolbar; three undisclosed limits in different units | one token group, one level module, one cap policy disclosed in the target line |

Keep and move: `_lib/{ansi,highlight,merge-lines,log-entry-parser,prepare-lines}.ts`
with tests are the parser core — the best code here; they move to
`components/console/_lib/` and `use-log-follow.ts` survives behind the primitive.

## 4. New features & actions

| # | Capability | Value | Surface | Data / API need | Effort | Dependency |
|---|---|---|---|---|---|---|
| 1 | **Saved searches** | Repeat an incident query without retyping | Console toolbar | URL state + `persisted-state.ts`; server-side named searches later | S | URL state (7) |
| 2 | **Level triage** | Find the error without reading 5,000 lines | Toolbar + gutter | `status` / `entry.level` already parse `error/warn/info/debug` | S | Counts are buffer-scoped, labelled so |
| 3 | **Match navigation** | Walk 40 matches without scrolling | Console | Existing `highlight.ts` ranges + index | S | none |
| 4 | **Run correlation** | "This container came from run 01J9…" and back | Console header, run detail | container→deployment provenance; `?deploymentId=` exists | M | Provenance field; until then link service+environment and say so |
| 5 | **Bounded ring buffer + load older** | Long streams without jank or OOM | Console | snapshot `tail`/`since`; runs page by offset | M | One cap in lines *and* bytes, disclosed |
| 6 | **Scoped copy / download** | Put the right evidence in a ticket | Toolbar | `formatLinesAsText` + scope (visible/filtered/buffered) | S | Ring buffer (5) for honest "buffered" |
| 7 | **Shareable console state** | Send a colleague the exact view | Header | `?container=&q=&levels=&since=&wrap=&follow=` | S | URL state |
| 8 | **Event → object → logs** | From "container died" to its last lines in one click | Activity, audit | rows carry `source` + ids; resolved route per kind | M | `EventTable`; id resolution for image/network/volume |

Honesty: level counts describe the buffered window, not the container lifetime;
copy/download name their scope; correlation is absent, not guessed, until it exists.

## 5. Implementation plan

1. **Tokens + console skeleton.** Add `--console-*`; create
   `components/console/{LogConsole,LogToolbar,LogLineRow,use-log-source}`; move the
   `_lib` core with tests. Mount `/docker/logs` only.
   Accept: parity with today plus level chips; no hard-coded colour in log surfaces.
2. **URL state + toolbar contract.** Target, q, levels, since/until, follow, wrap,
   timestamps, copy-link; an absent target shows a picker, never a silent pick.
   Accept: reload/back/bookmark restore the exact target and view.
3. **Performance and search.** Byte-capped ring buffer; parse once (already a
   `WeakMap`); coalesce chunks into one commit per frame; `content-visibility: auto`
   with fixed intrinsic line boxes; gate the modal source on `activeTab === 'logs'`
   (`D-13`); debounce search 150ms, highlight + dim, `n`/`N`.
   Accept: 5,000 lines at 50 lines/s stays responsive; an error stays visible.
4. **Run logs.** Move `deployment-logs-viewer` onto the console with a deployment
   adapter (paged history, stream, terminal copy, no follow when finished); delete
   the deployment source and Events tab from service Logs. Accept: the run id is the
   log's target; a finished run says its output is final.
5. **Service logs + modal.** Container adapter scoped to the service, replica select
   in the target slot, previous-container and node-unreachable states preserved;
   mount the console in the container tab; delete the atomics viewer and 20k buffer.
   Accept: no service log page renders a deployment log; no polling off-tab.
6. **Events + cleanup.** Extract `EventTable`/`EventDetail`, move selection to
   `?event=`, add cursor paging and object links, adopt the table in audit, delete
   the Docker versions and the surfaces above, `rg "Activity"`, document the console
   contract. Accept: an event opens a shareable sheet and links to its object.

## 6. Acceptance criteria

1. Exactly one component renders `role="log"`; all four mounts use it and no log
   surface hard-codes a colour.
2. Container, deployment, query, level set, time window, wrap and follow survive
   reload, back and bookmark; an absent target shows a picker.
3. Default search highlights and dims; "only matches" is explicit; match navigation
   moves selection and announces position.
4. Each stream is capped by lines and bytes, the cap is stated, dropping the oldest
   line does not rebuild the DOM, and copy/download label their scope.
5. A finished run's logs are finite, marked final, and never offer follow; service
   Logs contains no deployment log; `rg -n "Activity"` finds only engine activity,
   audit context and the inbox.
6. Activity selection is `?event=` in a side sheet, pages beyond 300 with a cursor,
   links to the object, and says "no match in loaded events — load older".
7. Levels are text plus a stripe, contrast passes both themes, the region is
   `aria-live="off"`, and stream state is announced once per change.
8. Mobile: full-height console, no page-level scroll, copy/download in the overflow
   menu, target and follow visible without scrolling.
9. `bun x turbo run lint type-check test --filter=@deployer/web` passes; deleted
   files leave no imports.

## Cross-slice notes

- Slice 04 owns `LogConsole` as a primitive; slice 06 decides whether `EventTable`
  extends `DataTableShell` or stays a compact timeline — it must not fork paging.
  Slice 08 supplies stream/empty/error copy; the console adds no vocabulary.
- Slice 09 measures the level palette; slice 10 owns the collapsed toolbar; slice 39
  owns the shortcut list this console joins.
- Docker slices 17–19 lose two viewers and one modal buffer; deployments slice 25
  owns the surface this console mounts inside; slice 27 keeps audit export unchanged.
