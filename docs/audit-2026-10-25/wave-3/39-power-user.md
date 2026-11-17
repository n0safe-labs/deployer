# 39 — Power-user journey: keyboard, command, multi-pane

## Verdict

The console has a keyboard *layer*, not a *product*. One global listener
(`keyboard-shortcuts.tsx`) binds `⌘K`, eight `g` chords, `?` and `⌘B`; the palette
fuzzy-matches `NAV_GROUPS` plus 100 projects and 100 services. That is a launcher:
deploy, rollback, cancel, scale, approve, tail a run, compare two, copy the view —
each still needs a page and a click.

Against the wave-2 promise (`31-app-shell.md`: "⌘K is everything searchable plus
real shell actions", features 1–5), four of eight shell capabilities are absent in
code: **no verbs, no pins, no focus mode, no recents across kinds**. Recents are
written only for nav rows (`go(href, entryId)`, line 192); projects and services
call `go(href)`, so "that service I looked at" is unrecorded by construction.

- **Search is capped at row 100 and client-filtered.** Two 100-row lists mount
  with the dashboard layout whether or not the palette opens (`layout.tsx:113`);
  `fuzzy.ts` narrows them, cmdk filters again. Row 101 is unreachable.
- **Chords are self-taught only.** Nothing shows a pending `g`; the sheet derives
  from unfiltered `NAV_GROUPS`, so role filtering is accidental.
- **Lists have no cursor.** Tables are tab-into-a-scroll-region plus mouse; logs
  (`role="log" tabIndex={0}`) scroll with no `/`, `n`/`N` or `j`/`k`.
- **Comparison is one click-only route.** `/environments/compare?a=&b=` is
  reachable only from a link in the environments view; two runs cannot sit
  side by side.
- **Copy is four components, zero verbs**; none copies the *view*.

Target: **four keyboard layers with one owner each** — chords, palette verbs, list
cursor, object bindings — plus one secondary pane.

## Target design

| Layer | Scope | Bindings | Owner |
|---|---|---|---|
| 0 Global | anywhere | `⌘K` palette · `⌘B` rail · `⌘.` focus · `?` help · `g <key>` jump · `Esc` unwind | `shell/keymap.ts` |
| 1 Verbs | palette `>` prefix | `>deploy`, `>rollback`, `>cancel`, `>scale`, `>approve`, `>copy link`, `>focus`, `>pin` | `ActionDef` registry |
| 2 List | focused list | `j/k` cursor · `↵` open · `o` new pane · `x` select · `/` filter | `use-list-cursor.ts` |
| 3 Object | deployment, service, node | `r` rollback · `c` cancel · `t` retry · `l` logs · `y` copy link | same registry |

`Esc` unwinds one layer: dialog → verbs → pane → focus → page. Nothing fires in a
text field except `⌘K` and `Esc`.

```
⌘K   > deploy api web to staging
     VERB    deploy      Deploy a service to an environment
     TARGET  api / web   two services named "web"
     ENV     staging     ● reachable, 1 env paused
     ⏎ run · ⇥ next arg · ⌘↵ run in place
```

Idle state is one list: **Pinned** (≤5) → **Recent** (≤6, all kinds) → **Jump**
(routes). Typing without `>` filters Jump + entities server-side, one query per
kind. Destructive verbs open the `ActionDef` confirm, never a second palette.

```
┌ deployment A ─────────────┬ deployment B ──────────────────┐
│ steps · logs · duration   │ steps · logs · duration        │
│                           │  ⇥ swap   x close   y link     │
└───────────────────────────┴────────────────────────────────┘
  ?pane=deployment:B  ← URL-owned: reload and share keep both
```

Split at ≥1280px; below that the secondary stacks under the primary and `o` opens
it as a route. `?compare=<id>` reuses the primitive on `/environments/compare` and
`/deployments/[id]`, so compare stops being a separate navigation model.

One store, `deployer.shell.recents`: `{kind, id, href, label, at}` with
`kind ∈ nav|project|service|deployment|node`, cap 6, labels resolved at render,
entries pruned when the target stops resolving. `deployer.shell.pins` has the
same shape, cap 5, rail top and palette top. Labels are never persisted.

`⌘.` sets `data-focus="on"` on the shell: rail, header and section strip leave the
layout grid, the page keeps its breadcrumb as one pill, a 44px "Exit focus · Esc"
control floats bottom-right. Session-only; `Esc` restores the previous focus.

`?` becomes two sections — **Global** and **On this page** (declared by the
focused surface through the same keymap) — and a `g …` HUD lists available targets
for the 600 ms window.

## Page organisation

No new page; three state moves. The `?` sheet stays a dialog — transient
reference, and a route would compete with the palette.

| Surface | Current | Target | Job |
|---|---|---|---|
| `/environments/compare?a=&b=` | exists, one entry link | keep; `c` on two selected env rows | compare without hunting a link |
| `/deployments/[id]` | single column | `?pane=<kind>:<id>` | side-by-side runs, shareable |
| `/docker/logs` | query/wrap/timestamps in `useState` | `?q=`, `?wrap=`, `?ts=` | a log view a colleague can open |

## Destructive actions

| Delete | Evidence | Why | Prerequisite |
|---|---|---|---|
| Palette `Recent` group as built | `go(href)` without `entryId` for projects/services | recents that miss what you did are a lie | unified recents store |
| `fuzzyMatch` over the 100-row lists | `command-palette.tsx:147–169` | guarantees unreachable rows and a second filter | server search per kind |
| `entryValue` corpus hack | `command-palette.tsx:91` | exists only because cmdk filters twice; `shouldFilter={false}` removes the need | P3 |
| `GO_TO_ENTRIES` / `SHORTCUT_ROWS` | `keyboard-shortcuts.tsx:22–43` | fourth naming authority, unfiltered by role | `routes.ts` + `sections.ts` |
| Palette footer chord hints | `command-palette.tsx:357–381` | duplicate the sheet and the HUD; advertise `g` with no visible chord | sheet v2 |
| Four copy components | `copy-id-button`, `docker-copy-button`, `network/copy-button`, `workload/CopyButton` | four behaviours for one clipboard, none for a view | one `CopyButton` + `y` |
| `?` dialog "Tip" block | `keyboard-shortcuts.tsx:158–164` | marketing copy inside a reference sheet | — |

Not deleted: `⌘B`, `g` chords (add the HUD), `command-palette-store` (one listener).

## New features & actions

| # | Capability | User value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Verb palette** (`>` prefix) | deploy/rollback/cancel/copy/pin from the keyboard | ⌘K | `ActionDef` + existing mutations | M | 23 |
| 2 | **Recents + pins across kinds** | the four things you touched, one keystroke away | palette, rail | localStorage; labels from shell catalogue | S | shell catalogue |
| 3 | **Focus mode** (`⌘.`) | full width for logs and run detail | global | none | S | — |
| 4 | **List cursor** (`j/k`, `/`, `↵`, `o`, `x`) | every table usable without a mouse | six list families | none (client) | M | 22 |
| 5 | **Secondary pane / compare** | two runs or two envs side by side, shareable | deployments, env compare, logs | `?pane=`, `?compare=` | M | #6 |
| 6 | **Copy view link** (`y`) | paste the exact filtered view into an incident thread | every surface | current URL + pane params | S | D8 |
| 7 | **Chord HUD + per-page help** | learn `g`, `j`, `y` where they are needed | global | keymap registry | S | #1 |
| 8 | **Row = link** (±⌘ new tab) | middle-click and ⌘-click behave like a browser | all lists | — | S | 22 |

`#1` v1 stays shell-safe: a verb the gate forbids is absent with its reason, never
a disabled row.

## Implementation plan

**P1 — keymap + discoverability.** `shell/keymap.ts` (chord, label, `when`,
handler) and `shortcut-sheet.tsx`; generate the global sheet section and the `g`
HUD from it; delete `SHORTCUT_ROWS`, `GO_TO_BINDINGS`, `GO_TO_ENTRIES`. Check:
every chorded rail entry is in the sheet, none for a role that cannot open it.

**P2 — recents/pins.** Extend `persisted-state.ts` with the typed store, write on
palette/cursor/rail navigation, resolve labels at render. Check: open a service,
reload, `⌘K` lists it; deleting it removes the row.

**P3 — palette v2.** `shouldFilter={false}`, debounced server query per kind, verb
mode with `>` and `⇥` argument stepping, `aria-live` count, `<Command label>`.
Check: a service in row 400 is found; `>deploy` lists only deployable ones.

**P4 — focus + cursor.** `FocusMode` provider in `app/dashboard/layout.tsx`;
`use-list-cursor.ts` wired into deployments, services, containers, images, nodes,
users. Check: `j j ↵` opens the third row; `⌘.` keeps page controls reachable.

**P5 — pane, copy, bindings.** `?pane=` on `/deployments/[id]` and `/docker/logs`,
`?compare=` on env compare, one `CopyButton`, `y` copies the view, `r`/`c`/`t`/`l`
resolve through `ActionDef`. Check: a `?pane=` URL opens two panes after reload;
`y` round-trips the filtered view.

## Acceptance criteria

1. Keyboard-only from `/deployments`: reach a service (⌘K), open its last run
   (`↵`), cancel it (`c` + confirm), copy the link (`y`).
2. Every chord in the `?` sheet is bound and every bound chord is in the sheet; a
   role-filtered session never sees a chord for a page it cannot open.
3. With 500 projects, a name outside the first 100 returns from `⌘K` in one server
   round-trip; the idle palette issues zero list requests.
4. Recents survive reload, cover all five kinds, and drop dead targets.
5. `Esc` from focus mode restores the previous focus; in the palette it closes only
   the palette.
6. `?pane=deployment:<id>` renders two panes after reload at ≥1280px and stacks
   below it, with no horizontal scroll at 375px.

## Open questions

- Does `deployment.trigger` accept a target environment yet? `>deploy` cannot
  name one until it does.
- Do analytics and env compare share one diff renderer? Decide before P5 to avoid
  a second compare implementation.
- Is `?q=` available on the service list? Verb search needs it to stop fetching
  100 rows.
- Does `⌘.` collide with an OS binding on the operators' platforms? Bind `⌘⇧.` as
  the fallback and show whichever is bound in the sheet.

## Cross-slice notes

- **05/11** own palette contents and the rail; this slice owns the keymap, cursor
  and pane, not the labels.
- **09** re-homes the skip link and focus order; focus mode must not create a
  second exit that skips `main`. **20** owns `LogConsole`, so `?q=` and `n`/`N`
  match stepping belong there.
- **23** must land `ActionDef` before verb mode can be honest; until then `>` has
  three shell verbs (`copy link`, `focus`, `pin`).
