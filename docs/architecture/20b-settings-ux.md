# 20b — Service settings: the operator surface

**Status:** target design, implementation-ready. Builds the screen for
[20](./20-service-settings-model.md) with the primitives of [17](./17-console-contracts.md);
the impact report it renders is [21](./21-settings-diff-engine.md) §21.6.

**Answers:** what the page is made of; how every registry control is edited, validated,
locked and explained; where a cross-field error lands; what the review sheet says before
Save; what happens to unsaved work; and what a browser case asserts.

**Decision in one paragraph.** The service settings page is **one route, one read model,
one draft, one patch, one review sheet**. Sections come from the registry
(`SettingSpec.section`), not from JSX. Every edit lands in an in-memory draft mirrored to
`sessionStorage`; nothing is written until the operator sees the grouped impact and saves
once. Each row always answers three questions in the same order — *what is this*, *where
does its value come from*, *why can I not change it* — using `describe-state.ts` and the
server's `provenance`, never a local re-derivation. Nothing disappears silently: a field
hidden by a predicate is disclosed under the field that hid it, counted in the overview,
and named in the review sheet if the draft would have sent it. Save never deploys
(§21.4.3); it writes settings, and the sheet says so.

---

## 20b.1 Invariants

1. **One read.** The page reads `services.settings?environmentId=` once and renders it. It
   does not merge the group tree, the browser seed (`domains/service-config/mock.ts`) or a
   second resolution. The instance lens changes the query key, not the model.
2. **One draft.** All controls write to a reducer (§20b.7.1). No control calls a mutation.
   The only mutations on the page are the review sheet's Save and the confirmation
   dialogs.
3. **One patch.** Save sends `{ baseEtag, expectedImpactHash, set, unset }` (doc 20
   §20.8.1) per scope; unchanged paths are absent. `null` is never sent.
4. **One answer per value.** `values[key]` plus `provenance[key]` is the whole truth about
   a value. The row never calls `resolveSetting` against local state.
5. **Nothing hides without a trace.** `appliesWhen` false removes the row from its section;
   the controlling row carries a disclosure naming what it hid, the overview counts it, and
   the review sheet lists any draft edit that will not be sent.
6. **One live region at a time.** Exactly one `role="alert"` on the page (the error
   summary or the blocked sheet group), plus one polite announcer for dynamic fields.
7. **Save never deploys.** Copy, review groups and button labels never imply a release.

---

## 20b.2 Page architecture

### 20b.2.1 Route and state

Route: `apps/dashboard/src/app/(app)/services/[serviceId]/settings/page.tsx`, inside
`ServiceFrame` (`.../_components/service-frame.tsx`) so the service header and
`ServiceTabs` stay. `Settings` is the page's `h2`; the shell's `h1` is the service name.

URL state, written with the repo's query grammar (`lib/query/**`, doc 17 §1) rather than
`useState`:

| Param | Values | Owner | History |
|---|---|---|---|
| `section` | `overview` (default), `source`, `build`, `runtime`, `health`, `release`, `network`, `placement` | section nav | push |
| `env` | `all` (default), an environment id | `InstanceScope` (§20b.2.5) | push |
| `q` | free text | toolbar search | replace, debounced 250 ms |
| `show` | `all`, `changed`, `locked`, `unavailable` | toolbar filter | replace |
| `focus` | a `ServiceSettingKey` | error summary / review "Fix" | push, then removed after focus |

`focus` exists because a `#hash` is not enough: the row must also move keyboard focus
(`row.tsx` calls `element.focus()` and `scrollIntoView({ block: 'center' })`). Old links
with `?section=releases|releases-and-approvals` map to `release`; any other unknown value
falls back to `overview` (the behaviour `parsePage` already has in
`.../settings/pages.ts`). `?env=` reuses the lens vocabulary of
`.../settings/lens-model.ts`, but stores an **environment id**, not a tier, because doc 20
scopes overlays per environment row.

### 20b.2.2 Frame and layout

```
PageFrame (service shell) ── PageHeader(service) ── ServiceTabs
└─ SettingsView
   ├─ h2 "Settings" + one-sentence description + profile chips
   ├─ SettingsToolbar      instance · search · show filter · "N unsaved" status
   ├─ grid  lg:grid-cols-[13rem_minmax(0,1fr)]
   │  ├─ SettingsNav      Overview + sections with counts (sticky, lg only)
   │  └─ section stack    max-w-3xl; each section h3 + anchor
   └─ SaveBar             sticky, only while dirty
```

`PageFrame` comes from the shell; `SettingsView` renders
`<div className="grid gap-8 lg:grid-cols-[13rem_minmax(0,1fr)]">` with the nav
`lg:sticky lg:top-20 lg:self-start` and the content column `max-w-3xl` — the readable
measure doc 17 §3 gives a form, applied to the column rather than the whole page so the nav
survives.

Profile chips (`Badge` from `packages/ui/src/dashboard/data/badge.tsx`) in the page head
show **why** fields differ: `Source: Git` · `Builder: Dockerfile` · `Runner: Swarm`. They
are read from `profile` in the read model and are not controls; they exist so a hidden
field has visible context before it is explained.

### 20b.2.3 Sections

Seven sections, in registry order, each `<section id="settings-<id>">` with
`scroll-mt-24` and an `h3`:

| Section | Holds (from doc 20 §20.4.1 / 20a) |
|---|---|
| `source` | provider, kind/repository, branch, root path, image, watch paths, preview branches |
| `build` | builder, dockerfile/compose file, install/build commands, output dir, args, build secrets, cache, timeout, build cpu/memory |
| `runtime` | runner, start command, argv, replicas, restart, resources, autoscale, update strategy, graceful shutdown |
| `health` | enabled, kind, probe fields, interval/timeout/retries/start period, command, expected status/text |
| `release` | pre/post-deploy commands, timeout, retention, release strategy |
| `network` | network mode, port mappings, secret refs, volumes |
| `placement` | constraints |

A section with no visible spec after `availabilityOf` and the `show` filter is not
rendered, and its nav entry disappears (the existing `pagesFor` rule). A section header
carries `meta` = `"3 changed · 2 locked"` and one quiet action, **Revert section**, which
discards the draft edits of that section only (disabled when none). Reverting more than one
field asks first (§20b.7.3).

### 20b.2.4 Overview vs one section

The overview is a **read-only digest**, never a control surface — same contract as
`overview-page.tsx` today, rebuilt on the read model:

| Block | Content | Action |
|---|---|---|
| Changed here | Own values at the current scope, grouped by section, one line each (`label — value`, chip) | row → section + `focus` |
| Locked by a group | `provenance.locked` rows, "Locked by Acme", effective value | opens the provenance popover; "Open Acme" only if the actor can edit that group |
| Not editable here | `binding.consumer === 'none'`, refused writes, `scope` mismatch under a lens: one sentence each | link to the section |
| Not shown for this configuration | fields hidden by `appliesWhen`, with the sentence "Hidden because Source kind is Image" | row → the controlling field |
| Kept as is | `extra` keys (§20b.9.3) | read-only inspector |

Counts in the nav entries: the changed count is a `CountBadge` (never 0) and the entry
carries `aria-label` "Build, 3 changed". The overview is where a reader lands when they do
not know which section owns a thing; one section is where they edit.

### 20b.2.5 Toolbar: instance, search, filter

**Instance** is the existing `InstanceScope` (`.../[serviceId]/_components/instance-scope.tsx`):
one chip per environment plus "All instances", a check mark as well as a border, and a
fixed "Shared" chip when the service has one instance. 20b adds one visual: a small dot on
a chip whose environment has an unsaved draft, with `aria-label` "Production, 2 unsaved
changes". The switch is **page-wide**, never per row (doc 20 §20.6.1).

Semantics:

- `all` → the service-scope document: the read sends no `environmentId`. `scope:
  'environment'` rows are visible but inert, with the reason "Choose an instance to change
  this" (they still show the effective value and its provenance).
- an environment → both scopes are editable; the draft splits into a service bucket and an
  environment bucket (§20b.7.1), and the review sheet groups them.

**Search** (`SearchInput`, `input/search-input.tsx`) matches label, hint and dotted key,
case- and diacritic-insensitive. It searches **hidden and unreadable rows too**, so search
can never claim a setting does not exist; a hit that `appliesWhen` hides renders with its
reason instead of a control. Placeholder: "Search settings". `/` focuses it; `Esc` clears.

**Show** is a `SegmentedControl` (4 options): All · Changed · Locked · Unavailable.

- Changed = has an own value at this scope **or** a draft edit.
- Locked = `provenance.locked`.
- Unavailable = refused, no-consumer, `scope` mismatch, unknown, or disabled by `requires`.

The toolbar ends with a quiet line: `"18 of 47 settings"` when filtered, otherwise
`"47 settings"`, plus `"3 unsaved"` while dirty. On `lg` all controls sit in one row; below
`lg` the search takes its own line and instance/filter share the next.

### 20b.2.6 Density

One row per setting, three text lines, 60 px minimum on desktop (the existing
`setting-line.tsx` grid: `sm:min-h-[3.75rem]`). Dividers, no cards, and no accordion: a
setting is never collapsed and a section is never collapsed (the nav switches sections, it
does not fold them). The overview's blocks are the page's only `Disclosure`s. `DataTable` is
used only for the two matrix views (§20b.3.4), never for the main list, because the main
list has per-row prose and a two-column control area that a table would squeeze.

### 20b.2.7 Dirty state, Save, Revert

A sticky `SaveBar` modelled on `UnsavedBar` (`domains/service-config/fields.tsx`) replaces
the current per-control "Saved" tick:

```
You have unsaved changes.                         [Discard]  [Review and save · 5]
Changes take effect at the next release.
```

- It appears when `draft.dirty`, is `position: sticky; bottom: 16px` (mobile: fixed above
  the safe area), and carries `role="region" aria-label="Unsaved changes"`.
- **Review and save** opens the review sheet (§20b.6). It is never the writer itself, so
  the button and the patch cannot disagree.
- **Discard** resets the draft to the saved baseline. One field: immediate. More than one:
  `ConfirmDialog` titled "Discard 3 unsaved changes?", consequence "Nothing has been saved.
  The values you changed stay as they were.", confirm label "Discard 3 changes" (one:
  "Discard 1 change").
- Blocked state: when the local checks already fail, the bar still says only `"You have unsaved changes."` (plus the count) and its button still opens the sheet. The reason is stated once, in the sheet's Blocked group; the bar is not a second place it lives (doc 21 §21.7.1).
- The per-row "Saved" tick and per-row toast are deleted. One save, one toast.

**Revert a row** is a row action (§20b.3.3) or `r` when the row has focus; it restores the
saved value at this scope. **Use inherited value** is the separate action that emits
`unset`. They are different verbs and never share a label.

### 20b.2.8 Keyboard

Registered on the page (the existing `onKeyDown` contract in `setting-line.tsx`, moved to
the list container so it survives rows):

| Key | Action |
|---|---|
| `j` / `↓`, `k` / `↑` | move between rows (roving `tabIndex`, one tab stop) |
| `Home` / `End` | first / last row |
| `Enter` or `e` | open the row's editor (a switch/segmented control takes focus instead) |
| `i` | open the provenance ladder |
| `r` | revert this row to the saved value |
| `u` | use the inherited value (only when an own value exists and is not locked) |
| `/` | focus search |
| `⌘S` / `Ctrl+S` | open the review sheet |
| `Esc` | close the open popover/sheet, then clear a non-empty search |
| `?` | shortcut list (`Shortcut`/`Kbd` from the kit, registered in the page keymap) |

Rows are keyboard-reachable end to end: Enter on a row opens the popover with focus in the
control; `Esc` returns focus to the row; the ladder popover returns focus to its trigger
(the existing `onCloseAutoFocus` handling in `ladder-popover.tsx` is kept).

### 20b.2.9 Loading, failure, empty

| State | Owner | Rule |
|---|---|---|
| First read | `SettingsSkeleton` (`feedback/skeleton.tsx`) shaped as nav + 6 rows | inside `ServiceFrame`, which already owns the page skeleton |
| Refetch on instance change | keep the current rows, `data-pending`, dim to 0.6 | no skeleton, no scroll reset (`PendingRegion` behaviour) |
| Failed read | `ReadError what="these settings"` with retry in place | never an empty page |
| Registry failed but values read | render with the bundled `SETTING_SPECS` fallback and `NotChecked sources={['settings schema']}` | doc 20 §20.6.1 |
| Nothing visible | `EmptyState` "No settings match" + Clear filters | only when a filter is the cause |

---

## 20b.3 One setting row

### 20b.3.1 Anatomy

```
│▌Health check timeout                                        [ 10 ] s  ⌄   ⓘ   ↺
│ How long one probe may take before it counts as a failure.
│ ● Set here · Applies to production only · Default 10 s
```

- The 2 px left rule is `RULE_CLASS[described.rule]` (`.../settings/state-marker.tsx`):
  green = own value here, ink = locked, none = inherited/default/unset.
- Line 1: label (`text-sm font-medium`), the control right-aligned, and two icon buttons
  (`size-11` on a phone, `size-8` from `sm`): provenance (`i`, `Waypoints`) and
  revert/use-inherited (`↺`).
- Line 2: hint, always visible, `text-xs leading-4`, truncated on desktop with `title`.
- Line 3: `StateMarker` + word + detail from `describeState()`; or, when the row has an
  error, the error replaces the state line (`role="alert"` is **not** used here; see
  §20b.8.3).
- The row is `<li id="row-<key>" data-setting-key="<key>" tabIndex={active ? 0 : -1}>`
  inside a labelled `<ul>` — the existing `SettingList` contract.

### 20b.3.2 Where the words come from

No row computes provenance. The read model's `provenance[key]` maps one-to-one onto
`StateFacts` (`.../settings/describe-state.ts`), so the existing vocabulary and copy are
kept:

| Server `Provenance` | `StateFacts` | Rendered |
|---|---|---|
| `source: 'service'` and this service is the level | `setHere: true` | `Set here` |
| `source: 'environment'` | `setHere: true`, `lensScoped: true` | `Set here · Applies to production only` |
| `source: 'group'`, `levelName` | `hasValue: true`, `from: levelName` | `From Platform` |
| `source: 'default'` | `hasDefault: true` | `Platform default · Change it here to set your own` |
| `source: 'computed'`, `derivedFrom` | `hasDefault: true` + a ladder note | `Computed · from runtime.port` |
| `locked: true`, `enforcedBy` | `lockedBy: levelName` | `Locked by Platform · Only Platform can change it` |
| nothing | `hasValue: false`, `hasDefault: false` | `Not set` |
| `mode: 'merge'`, `layers[]` | `adds[]` | `Adds up with Acme: …` |

The ladder popover (`.../settings/ladder-popover.tsx`) keeps its rendering and footer verbs
(**Set a value here**, **Use the inherited one**, **Lock for everything below** on groups)
but reads `provenance.layers` instead of `buildLadder(state, …)`. Computed defaults add one
line: `Computed from Health check interval (30 s)` with links that focus those rows.
`services.explainSetting` is fetched only when the page did not ship provenance for a key
(the popover's lazy path).

### 20b.3.3 Row states

| State | Control | Actions | Why-word |
|---|---|---|---|
| Editable, own value | live | Revert · Use inherited · Provenance | `Set here` |
| Editable, inherited | live, value muted + dashed border | Provenance · (no revert) | `From Acme` |
| Editable, unset, has default | live, placeholder = default value in muted text | Provenance | `Platform default` |
| Locked by group | **plain text**, lock glyph, no input | Provenance · Open group (capability-gated) | `Locked by Acme` |
| Disabled by `requires` | inert input, `aria-disabled` | Provenance · "Fix the condition" link to the controller | `requiresReason` |
| No consumer / refused | plain mono text | Provenance · "Nothing reads this yet" | reason from `binding.consumer: 'none'` |
| Wrong scope under lens | inert, shows the service value | "Show all instances" | `Same in every environment` |
| Unknown (`extra`) | plain mono text | none | `Unknown to this version` |
| No capability (`service:update` false) | plain text | none | `Read-only` + the whole page is read-only |

Locked is **not** a disabled input: a grey box an operator can focus and type into but
cannot submit is the fake control doc 17 §5 forbids. It is text plus a link to the level
that owns it.

### 20b.3.4 Two read-only matrix views

Both reuse `DataTable` and are views of the same draft, not a second editor:

1. **By environment** — `.../settings/by-environment.tsx` rebuilt on the read model: one
   row per setting, a column per environment, a dot when the environment overlay sets it.
   Header action "Edit in the list" returns to `?section=`. Read-only in 20b (an overlay is
   edited in the instance lens) so the matrix cannot become a second write path.
2. **Provenance matrix** — optional, behind the overview: setting × level, with the winning
   cell marked. Useful for debugging a lock; never editable.

---

## 20b.4 Control by control

All controls share the draft contract: `onChange` mutates the draft; `commitNow` exists
only for the keyboard `Enter`/blur path; none performs I/O. The dispatcher is
`control.tsx`, one file per kind under `controls/`, replacing the switch in
`.../settings/value-control.tsx`. The existing implementations stay as the visual
reference; the changes are listed per kind below.

| Kind | Surface | Renderer |
|---|---|---|
| text | inline input; sheet when `maxLength > 200` | `TextInput`/`Textarea` |
| number | inline input + unit word | `NumberField` |
| quantity | inline number + unit `Select` (MiB/GiB) | `QuantityField` |
| duration | inline amount + unit `Select` (m/h/d) | `DurationControl` |
| boolean | inline `Switch` | `Switch` |
| select | inline `SegmentedControl` when 2–4 static available options, else `Select` | both |
| multi-select | popover checkbox list, filter when > 8; sheet when > 20 | `Checkbox` + `SearchInput` |
| secret | `Select` of references + "Manage secrets" | `Select` |
| map | inline ≤ 6 rows; sheet above | row table |
| list | chips input ≤ 10; sheet above | `TextInput` + chips |
| rows | inline table; sheet on a phone or when a row has > 3 fields | `RowsEditor` |
| union / variant | the variant key as a select; cases below it | `Select` |

### 20b.4.1 text

`mono` for domains, paths, image refs, env names; `autoCapitalize="none"
autoCorrect="off" spellCheck={false}`. Lower-casing for `domain|hostname|slug|env-name`
happens **on blur**, not per keystroke (the existing live lower-casing moves the caret).
Clearing a field with a saved value emits `unset` and the row falls back to inheritance or
the default; an empty string is never sent where the registry says a string is meaningful.
The draft is the undo, so clearing does not ask.

### 20b.4.2 number and quantity

Range text under the control comes from `rangeText()` (existing, verbatim): "Between 0 and
100", "1 or more in steps of 1". The input accepts intermediate text (`1.`) and only emits
a number when valid; on blur, text snaps back to the emitted number. Out-of-range is not
clamped silently: it shows "Use 100 or less." and keeps the typed text until fixed.

Quantity canonicalises to MiB (`runtime.resources.memoryMiB`) or cores (CPU). The unit
`Select` is a display choice and is remembered per row for the session; switching GiB→MiB
does not change the value. The hint shows the canonical value when the unit is not the
canonical one: `"1536 MiB"`.

### 20b.4.3 duration

Amount + unit select, canonical seconds in the draft. `0` is valid where the registry
allows it (`gracefulShutdownSeconds`); the control never invents a minimum. The unit select
commits immediately (a unit change is a value change).

### 20b.4.4 boolean

`Switch` with `onLabel`/`offLabel` beside it ("On"/"Off", or the spec's words). A switch
writes the draft on change; it has no Save of its own. When the key is `scope:
'service'` and the lens is an environment, the switch is frozen with the standard reason.

### 20b.4.5 select

Inline `SegmentedControl` under the same conditions the row uses today (2–4 static options,
none disabled, current value valid). Otherwise `Select`. An unavailable option is present
but disabled with `description` = `optionRules[].reason` ("Not available while the baseline
is production"); a current value that is no longer offered appears first, disabled, with
"Not available here any more. Choose another." and the row gets a warning state until it is
changed (the value stays in the draft untouched — the server refusal arrives at save, and
the review sheet shows it as Blocked).

### 20b.4.6 multi-select

Checkbox list in a popover, filter above 8 options, `"3 of 5 chosen"` below, stale entries
kept checked and explained. In the draft model the old "Apply choice" step is removed: each
tick is a draft edit and "Done" only closes. `sensitive` lists (where a wrong change is
costly) do not get a second confirm per tick; they get the review sheet, which is the one
confirmation.

### 20b.4.7 secret

Value is `{ kind: 'secret-ref', ref }`; the read model returns `{ set: true, masked }` and
never the literal. The control is a `Select` whose options come from the registry's option
source for secret references, plus a quiet **Manage secrets** link and an **Add a reference**
sheet (`secret-sheet.tsx`, a `FormSheet`) so the draft is not abandoned. When no secret
manager is connected, the `EmptyChoices` panel from `value-control.tsx` is reused verbatim:
the sentence plus one button to the page that connects one.

Rules: placeholder "Choose a secret"; a literal pasted into any control is refused by the
server as `secret_literal`, and the review sheet says only that the field was refused. The
row's state line reports `Set (not shown)` rather than a value. Copy for every error path:
presence only — "The secret reference was refused." — never a fragment of a value.

### 20b.4.8 map

A table of name/value rows (existing `MapControl`), with the key column mono and the value
column mono. Rows keep identity by an internal id (`MapRow.id`) so typing never loses focus.
Blank rows are ignored, not saved. Duplicate names error on the **second** row. `max` shows
`"3 of 5"` and disables **Add entry** with the reason "5 entries is the limit." Up to 6
rows edit inline; above that the same component opens in a `Sheet` — the one change from
today's `usesSheet`, which opens a sheet for every map.

### 20b.4.9 list

For `string[]` keys (`source.watchPaths`, `runtime.args`, `runtime.secretRefs`,
`build.buildSecrets`):

- A chip field: type, `Enter` or `,` adds a chip, `Backspace` on empty input removes the
  last, each chip has a remove button named `Remove src/**`.
- Per-item validation on add and on blur; the invalid chip is marked (`aria-invalid` on its
  remove button's container, error text below) and stays until fixed or removed.
- Above 10 items the inline field becomes a "11 items · Edit list" button opening the list
  editor in a `Sheet`, which is the same component in `stacked` mode.
- Empty is one sentence from the spec's `hint` plus the input, never "No items".

### 20b.4.10 rows

`rows-editor.tsx`, the only new structural control. A `rows` spec
(`RowsControl`, doc 20 §20.3.5) declares fields, `min`, `max`, `identity`, `uniqueBy`.

| Concern | Rule |
|---|---|
| Add | Button **Add row** below the table; appends and focuses the first field of the new row (`autoFocus` on the freshly added row only, the existing `fresh` pattern) |
| Remove | One X `IconButton` per row, `aria-label` "Remove row 2, POSTGRES_URL"; no dialog (the draft is undoable) |
| Reorder | Only when the spec is `ordered` (port mappings, volumes, constraints). `ordered` is a one-line addition to `RowsControl` and is the only registry change this control needs. A drag handle **plus** `Alt+↑`/`Alt+↓` on the handle, which is a real button: "Move row 2 up". Drag is never the only way |
| Cell editors | Reuse the same control components in `compact` mode; a cell error renders under the cell, not under the table |
| Identity | React keys and focus come from `identity` (`id`); a new row gets a client-only id and the id is not written unless `identity` is a declared field |
| Unique | `uniqueBy` errors attach to the later row's field (never the first) and the message names the other row: "POSTGRES_URL is already used by row 1." |
| min/max | `min` shows "2 rows required" as a hint; under `min` the table is a blocking state (review sheet Blocked). `max` disables Add with "6 rows is the limit" |
| Empty | One sentence from the spec's `hint` ("None yet. Add the first one."), never an empty grid with headers |
| Narrow | Below `md`, each row becomes a bordered card with labelled cells stacked; reorder buttons sit in the card header |

Per-field issues arrive from `issuesOf()` with `rowIndex` and `path: rows[2].key`
(doc 20 §20.3.5); the editor keys its error map by that path. Server issues with the same
shape land in the same place.

### 20b.4.11 union / variant

The variant key is an ordinary `select` (`source.kind`, `health.kind`,
`runtime.runner`). Under it, the cases are ordinary specs whose `appliesWhen` names the
value. The switch is rendered as a `SegmentedControl` when 2–4 cases; changing it:

1. sets the variant key in the draft;
2. moves every draft edit belonging to a now-inactive case into `draft.dormant` (kept, not
   sent);
3. restores dormant edits when the variant flips back inside the same draft;
4. announces "3 settings were hidden, 1 draft change is not being sent." in the polite
   announcer;
5. moves focus, if it was inside a hidden case, to the variant control.

`dormant` is dropped on save, and the review sheet's "Not sent" list names each path with
the sentence "Source kind is Image". The server's `variant_mismatch` issue lands on the
variant control, because the only fix is a different case.

---

## 20b.5 Cross-field rules

### 20b.5.1 One evaluator, both sides

The client validates the draft by calling the same `issuesOf(specs, values, profile)` from
`packages/contracts/entities/src/entities/settings/evaluate.ts` that the server runs
(doc 20 §20.3.7). It runs over the **merged, resolved** draft — the patch applied to the
saved document, then inheritance, then computed defaults — so a rule sees the value that
would exist after saving, not the fragment. No health rule, limit rule or uniqueness rule
is re-implemented in the dashboard.

### 20b.5.2 Where an error lands

Exactly one row owns each issue; the others involved get a quiet cross-reference, never a
red line.

| Server `code` | Lands on | Other participants |
|---|---|---|
| `required` | the field that must be filled | — |
| `check_failed` (with `path`) | `path` | the keys named in `condition` get `Used by <label>` in their state line |
| `unique` (rows) | the second/later duplicate cell | the first row is named in the message |
| `exactly-one` | the rows control's header line | each affected row keeps a neutral marker |
| `requires` | the field that is set but not allowed | the condition's field is linked ("Because Runner is Compose") |
| `option_unavailable` | the select | the option's reason is in the disabled option |
| `variant_mismatch` | the variant key | — |
| `enforced` | the row, with `enforcedBy.name` | — |
| `scope` | the row ("Same in every environment") | — |
| `secret_literal` | the reference field, presence-only copy | — |
| `row` | `rows[rowIndex].<field>` | — |
| `unknown_key` / `not_editable` | cannot arrive from this UI; if it does, the Blocked group lists it by key and the message | — |

The message is the registry's `Check.message`; the form never rewrites it, so the browser
and the API say the same sentence. The server's `hint` is appended as a second sentence in
muted text.

### 20b.5.3 A dependent field that disappeared

Three disclosures, in order of proximity:

1. **On the controller**, immediately after the change: a persistent `Disclosure`
   ("2 settings are hidden by this choice") listing `Health check path`, `Health check
   port` and the sentence "Hidden because Health check type is Command." It is a
   `Disclosure`, not a transient hint, so it is still there a week later.
2. **Announced** once: the polite announcer says "2 settings were hidden because Health
   check type is Command."
3. **In the overview**, the "Not shown for this configuration" block lists every hidden
   field with its reason.

A draft edit that existed before the hide is not lost: it moves to `dormant` (§20b.4.11)
and the review sheet says it will not be sent.

### 20b.5.4 Conflicting numeric ranges before submit

Paired bounds (`timeout < interval`, `min ≤ max`, `limit ≥ reservation`, `maxSurge +
maxUnavailable ≥ 1`) get a **pair note**: both values are echoed in the sentence under the
field that must change, so the operator sees the conflict without opening anything.

```
Health check timeout                [ 40 ] s
The timeout must be shorter than the interval (30 s).
Health check interval  30 s  ← used by the timeout
```

- The violating side is computed from the `Check.path`; if the check has no path (legacy),
  the UI puts it on the second field of the pair, in registry order.
- The pair's two rows are linked with `aria-describedby` both ways, so a screen-reader user
  hears the other bound when the field is focused.
- No HTML `min`/`max` cross-constraint: each input enforces only its own literal bounds, so
  the browser never blocks typing a temporarily invalid pair.
- The page-level summary counts it once ("1 problem") and lists it with a link, so a long
  section cannot hide a conflict.

---

## 20b.6 Review and impact sheet

### 20b.6.1 Shape and trigger

A `Sheet` (`packages/ui/src/dashboard/overlay/sheet.tsx`) with `size="xl"`, not a
`FormSheet` and not a modal: it holds a long report, acknowledgements and a scroll region,
and it is not a record create/edit. `ConfirmDialog` (`overlay/confirm-dialog.tsx`, the
implementation of doc 17's `DecisionDialog` tiers) is used for the two genuine decisions:
discard-all, and the destructive confirmation when a change is irreversible.

Opened by **Review and save**, `⌘S`, or automatically when Save on the bar is pressed. It
is prefilled by a debounced `services.settingsImpact` query keyed by
`['service-impact', serviceId, envId, patchHash]` (400 ms), so it normally opens warm; if
the request is still in flight the sheet shows `SkeletonCard` lines and the button reads
"Checking impact…".

Title: `Review 5 changes to api-gateway`. Description: `Nothing is deployed by saving.
These changes take effect at the next release.` (When every change is `appliesAt:
'immediate'` the second sentence becomes "Routes and DNS records change now.") The footer is
`Cancel` (first in the DOM, focused on open) and the primary `Save 5 changes`; `pending`
blocks both close paths the way `FormSheet` does.

### 20b.6.2 Grouping

Groups appear in this fixed order; empty groups are omitted.

| Group | Source | Rendering |
|---|---|---|
| **Blocked** | `report.blocked[]`, plus draft/server validation failures | the sheet's one `InlineAlert tone="danger"` (its only `role="alert"`), then one row per entry with code, message and a **Fix** action. Save disabled |
| **Routes and DNS** | `appliesAt: 'immediate'` | route/dns changes; one row each: label, `from → to`, the `explanation` sentence |
| **Recreate** | `severity: 'recreate'` and the runner change | the container is replaced: connections drop. One sentence at group head |
| **Rolling replacement** | `severity: 'rollout'` | swarm start-first; the release requirement |
| **Scale only** | `severity: 'scale'` | replicas only; "No task is replaced" |
| **Release** | `report.release` | required/rebuilds and why; "rebuilt image" when `rebuilds` |
| **Approval** | `report.approval` | informational for Save: "A release after this save needs an owner or maintainer." plus `decidableBy` and `requesterCanDecide` |
| **Needs your confirmation** | `confirmations[]` + `severity: 'destructive'` | danger frame, checkbox per confirmation, typed phrase when data loss |
| **Stays the same** | `report.kept[]`, collapsed | `KeyValueList`-style lines; the "what I did not touch" answer |
| **Not sent** | draft `dormant` + hidden edits | one line per path and the sentence why |

Each group header: label + `CountBadge`. `route` and `dns` are not merged into
"Recreate": they apply now and the distinction is the point. When the draft has both
buckets, every change row carries a scope chip (`Everywhere` or the environment name), and
the save sentence names the two writes: "Saves 3 service values and 2 production overrides."

Two button labels are fixed so tests and copy cannot drift: the bar's button reads
`Review and save · 3`, and the sheet's primary button reads `Save 3 changes` (singular
`Save 1 change`). The label always matches `report.summary.changedSettings`.

### 20b.6.3 Long lists

- Per group, the first **8** rows; then `Show all 23` (a `Button variant="quiet"`) which
  expands in place. The cap applies independently per group so one noisy section cannot
  hide another group's one-line verdict.
- Groups collapse only when `report.changes.length > 12`; **Blocked** and **Needs your
  confirmation** are never collapsed, ever.
- `Stays the same` is always collapsed and capped at 8 with the same expander.
- No virtualisation in the sheet: a settings patch is bounded by the number of visible
  specs, and a `DataTable` inside a sheet would nest two scroll containers.

### 20b.6.4 Destructive confirmation

Two tiers, both inside the sheet so the patch is not re-fetched:

- **Acknowledge** — one `Checkbox` per `confirmations[]` entry, label = the server's
  message, `required`. Save enables when all are checked.
- **Typed** — when the destructive set includes data loss (a removed mount target, a
  removed secret/config the workload may need), a `TextInput` labelled "Type `api-gateway`
  to confirm" appears; the Save button unlocks only when `phraseMatches` (`lib/confirm.ts`)
  holds. This mirrors `ConfirmDialog.confirmPhrase` without stacking a second overlay.

Changing the patch resets all acknowledgements and the typed phrase; acknowledgements are
stored with the `impactHash` they were given for, so they cannot survive a re-render of a
different report.

### 20b.6.5 Stale preview and stale etag

Two conflicts, two messages, never one generic "conflict":

| Conflict | Signal | Behaviour |
|---|---|---|
| The impact preview is out of date (a fact moved: lane, env value, zone) | `409 ImpactStale` carrying the fresh report | The sheet **stays open**, the fresh report replaces the body, `InlineAlert tone="warn"` "This preview was out of date. The impact below is the current one." Acknowledgements reset, Save disabled until re-acknowledged |
| The settings changed elsewhere (another tab, another operator) | `409 stale_etag` with the current etag | `InlineAlert tone="warn"` "These settings changed in another tab." Actions: **Reload and keep my changes** (rebase the draft on the fresh document, list conflicting keys) and **Discard mine and reload**. Never silently merge |

`Reload and keep my changes` applies only paths the other writer did not touch; a path both
touched is listed under the heading **Also changed in the other tab** (one line per path,
`Replicas`: keep mine / take theirs) and the operator chooses per path. If there are none,
the rebase is one click with a success sentence.

### 20b.6.6 What Save does when blocked

- Save is `disabled` with the reason as its accessible description, not as a tooltip:
  `"Can't save: Swarm is not available on this node."`
- **Fix** on a blocked row closes the sheet, sets `?section=` + `focus=`, and moves focus
  to the row. The draft is untouched; the block and the fix live on the same page.
- Blocks that cannot be fixed on this page (executor unavailable, a trigger-policy refusal
  that needs a different environment) render a link instead of a button, and Save stays
  disabled. There is no toast and no optimistic save.
- A blocked state does not discard the draft; leaving and returning restores it (§20b.7).

### 20b.6.7 The save itself

1. `POST services.settingsImpact` (already warm) → report.
2. Operator acknowledges → Save.
3. `PATCH services.patchSettings` with `{ baseEtag, expectedImpactHash, set, unset }`;
   when the draft has both buckets, the service patch is sent first, then
   `patchEnvironmentSettings`. A failure between them keeps the draft and states plainly
   which half saved: "The service values were saved. The production overrides were not."
4. Success: sheet closes, `notify.success("5 settings saved")`, baseline reset from the
   response, one refetch of the read model. No redirect, no scroll reset.
5. Validation failure (`settings_invalid`): the sheet stays open and the issues join the
   **Blocked** group — one alert, one list, each row with a Fix link — so the browser never
   shows two problem channels. The returned etag replaces the baseline so the next attempt
   is not instantly stale.

The page is not painted optimistically: the draft already shows the intended value, and the
`baseEtag` in `patchSettings` is used for conflict detection, not for a provisional render.
A save that the server refuses therefore leaves the screen exactly as reviewed, with the
reason in the sheet.

---

## 20b.7 Unsaved-change safety

### 20b.7.1 The draft

```ts
type PatchMap = { set: Map<ServiceSettingKey, JsonValue>; unset: Set<ServiceSettingKey> }

type SettingsDraft = {
    baseEtag: string
    serviceId: string
    /** null when the lens is "All instances" (service route). */
    environmentId: string | null
    /** scope: 'service' keys, sent to PATCH /settings. */
    service: PatchMap
    /** scope: 'environment' keys, sent to PATCH /environments/:id/settings. */
    environment: PatchMap
    /** Edits under a variant that is not active; kept, never sent. */
    dormant: Map<ServiceSettingKey, JsonValue>
    dirtyKeys: ReadonlySet<ServiceSettingKey>
}
```

The reducer has five actions: `set(key, value)`, `unset(key)`, `revert(key)`,
`switchVariant(key, value)`, `reset(all | section)`. `set` removes a pending `unset` and
vice versa. Returning a field to its saved value **removes** it from both maps, so an
untouched-on-net field is not sent (the `patch.spec.ts` case doc 20 asks for).

Two invariants the reducer enforces:

- a `scope: 'service'` key never lands in the `environment` bucket, and vice versa — the
  wrong-bucket action is a programming error, asserted in dev;
- a secret literal never enters the draft (the control only ever produces a ref).

### 20b.7.2 Navigation

- **Same-page navigation** (`section`, `env`, `q`, `show`) always preserves the draft and
  never asks. These are view changes.
- **Leaving the page** (another service tab, the sidebar, a link into the group) with
  `dirtyKeys.size > 0`: a document-level capture handler intercepts same-origin `<a>`
  clicks (skipping modifier-clicks, `target="_blank"` and download links) and opens a
  `ConfirmDialog`: title "Leave with unsaved changes?", consequence "3 changes to
  api-gateway have not been saved."; **Keep editing** (first, focused) and **Leave and
  discard**. `router.push` from a button is guarded by `useUnsavedGuard().confirm()` at the
  call site.
- **Back/Forward**: `popstate` with a dirty draft is guarded the same way; if confirmed,
  the draft is cleared before the history move completes.

### 20b.7.3 Discard

`Discard` on the bar, or `Revert section`, or a per-row revert:

| Scope | Confirmation |
|---|---|
| one row | none (the row's saved value is one click away) |
| one section | none when it holds 1 change; `ConfirmDialog` above 1 |
| whole draft | always `ConfirmDialog`, consequence names the count and "Nothing has been saved." |

### 20b.7.4 Environment switch

The draft is keyed by `(serviceId, environmentId)`, so switching instances does not merge
or discard:

- The bar text names the instance when a draft exists off-screen: `"2 unsaved changes in
  production"`.
- The instance chip carries a dot while that environment has a draft.
- Switching back restores the earlier draft (memory first, `sessionStorage` if the page was
  reloaded).
- Service-scope edits live in the `null` bucket and are visible from every lens; the page
  shows them as "Same in every environment" once saved, which is what `scope: 'service'`
  means.

### 20b.7.5 Concurrent edits and reload

- **Soft signal**: `services.settings` is refetched on window focus. If the etag moved and
  the draft is clean, the new document replaces the baseline silently. If dirty, an
  `InlineAlert tone="warn"` above the bar says "These settings changed in another tab." with
  **Compare** (opens the rebase list §20b.6.5) and **Reload**.
- **Save** always sends `baseEtag`; the server is authoritative.
- **Reload**: the draft is mirrored to
  `sessionStorage['deployer:settings-draft:' + serviceId + ':' + (envId ?? 'service')]`
  after 300 ms of idle, as `{ baseEtag, service, environment, dormant }` (no secrets are
  ever in it). On mount, it is restored only when:
  - `baseEtag` equals the fetched etag → restore, and show `InlineAlert tone="info"`
    "Restored unsaved changes from this session." with **Discard**;
  - the etag differs → do **not** restore; show "Unsaved changes from an older version
    were not restored. Reload again or re-apply them." and delete the key. Never a silent
    merge.
- **Browser close / reload** with a dirty draft: `beforeunload` calls `preventDefault()`
  for the native prompt. The prompt cannot be styled; `sessionStorage` is what makes the
  reload survivable when the operator chooses to stay.

### 20b.7.6 What is preserved, in one table

| Event | Draft | URL | Saved values |
|---|---|---|---|
| Section/instance/search change | preserved | updated | untouched |
| Leave route, confirmed | cleared | — | untouched |
| Reload, etag same | restored | kept | re-read |
| Reload, etag moved | dropped after notice | kept | re-read |
| Another tab writes | preserved, warning | — | re-read on focus |
| Save succeeds | cleared, baseline = response | — | written |
| Save fails validation | preserved | — | untouched |
| 409 `stale_etag` | preserved until the operator chooses | — | re-read |

---

## 20b.8 Accessibility and copy

### 20b.8.1 Labels and descriptions

- Each row's control is named by the row's visible label: `aria-labelledby` to the label
  `<span id="row-<key>-label">` for composite controls, or a real `<label for>` when the
  control is one input. Never a duplicated `aria-label` that drifts from the visible text.
- `aria-describedby` names, in order: hint, state line, error. The state line is part of the
  description, so "From Acme" and "Locked by Platform" are heard on focus — the provenance
  is not a colour or a tooltip.
- The two icon buttons carry labels: "Where Health check timeout comes from", "Revert
  Health check timeout", "Use the inherited value for Health check timeout".
- `Field` (`packages/ui/src/dashboard/input/field.tsx`) still owns label/hint/error wiring
  for the controls inside it. It gains one prop, `announceError?: 'polite' | 'none'`
  (default `polite`), because a page-level error summary plus a polite per-field message
  double-announces; settings rows pass `announceError="none"` and rely on the summary.

### 20b.8.2 Landmarks and headings

`h1` = service name (shell), `h2` = Settings, `h3` = section. The nav is
`<nav aria-label="Settings sections">`; the list is `<ul aria-label="Source settings">`
(the section label). The save bar is a labelled region; the review is a `Sheet` with
`title`/`description` wired by the primitive.

### 20b.8.3 Error summary and focus

On a failed **Review and save** (or a failed server save):

1. Focus moves to one summary block. When the review sheet is open it is inside the sheet,
   above the Save button; when Save was pressed on the page without a sheet, it sits above
   the bar. Either way it is one `InlineAlert tone="danger"` (which is `role="alert"`),
   titled `"3 settings need attention"`, listing up to three `label — message` items, then
   "and 2 more".
2. Each item is a button that closes the sheet, sets `?focus=`, and focuses that row's
   control.
3. The summary is the only `role="alert"`; per-field messages are `aria-live="off"` and
   revealed through `aria-describedby`.
4. When a field error disappears, the summary item disappears and no announcement is made
   (removal is not information).
5. After a successful save, focus returns to **Review and save** if it still exists,
   otherwise to the section heading; the success toast is the only announcement.

### 20b.8.4 Dynamic fields

One `VisuallyHidden` `aria-live="polite"` region per page (`announcer.tsx`), fed by named
events, never by a rendered diff:

| Event | Announcement | Focus |
|---|---|---|
| row added | "Row 3 added to Build arguments." | first field of the new row |
| row removed | "Row 2 removed. 4 rows remain." | next row's remove button, else Add row |
| row moved | "POSTGRES_URL moved to row 1." | the move button on the moved row |
| variant switch hides fields | "3 settings hidden because Source kind is Image." | variant control if focus was in a hidden row, else unchanged |
| draft restored | "Restored unsaved changes from this session." | first restored row |
| inherited value applied | "Health check path now follows the group value." | the row's control |
| lock detected after save | "Replicas is now locked by Platform." | the row |

Drag-and-drop is never the only reordering mechanism (`Alt+↑/↓` on a real button), so a
keyboard or switch user can do everything a pointer user can.

### 20b.8.5 Copy

Sentence case, what to do, no apologies, no "invalid", no emoji. The canonical strings:

| Situation | Text |
|---|---|
| required, empty | "Enter a start command." |
| out of range | "Use 100 or less." |
| not a number | "Enter a number." |
| duplicate row key | "POSTGRES_URL is already used by row 1." |
| timeout vs interval | "The timeout must be shorter than the interval (30 s)." |
| min above max | "The maximum must be at least the minimum (2)." |
| both rolling counters zero | "Allow at least one extra or one unavailable instance." |
| path traversal | "Use a path inside the repository." |
| locked | "Only Platform can change it." |
| wrong scope | "Same in every environment." |
| no consumer | "Nothing reads this setting yet, so it cannot be edited." |
| unknown key | "This version does not know this setting. It is kept as it is." |
| no capability | "You can view these settings but not change them." |
| stale etag | "These settings changed in another tab." |
| stale impact | "This preview was out of date. The impact below is the current one." |
| blocked executor | "Kubernetes is not available on this node. Choose a runner that can run." |
| secret refused | "The secret reference was refused." |
| save failed, unknown | "Couldn't save settings. Try again." + the API message |

---

## 20b.9 Narrow layouts and read-only states

### 20b.9.1 Below `sm`

- Nav becomes the `Select` from `settings-page-nav.tsx`; instance becomes a `Select`
  labelled "Instance"; section and instance are two rows, not one.
- Each row stacks: label + state on top, control full-width below, icon buttons to the
  right of the label line. The 2 px rule stays (state never rests on colour).
- The toolbar search is full width; `show` scrolls sideways inside the
  `SegmentedControl`'s own overflow (the primitive already does this).
- Rows editors render as cards, one per row, with labels per cell.
- The save bar is fixed above `env(safe-area-inset-bottom)`, two buttons each `flex-1`.
- The review sheet is full-height, body scrolls, footer sticky; "Stays the same" is a
  definition list, never a table.
- Tap targets ≥ 44 px: the icon buttons are `size-11 sm:size-8` (existing pattern).

### 20b.9.2 Read-only matrix

| Cause | Visible as | Control | Where explained |
|---|---|---|---|
| `binding.consumer === 'none'` | row in its section | none, mono text | `Reason` under the row + overview "Not editable here" |
| refused write (storage quota, traefik config) | row, plain text | none | the parity reason sentence |
| locked by a group | row, lock glyph | plain text | state line + ladder |
| `requires` unmet | row, inert control | inert | `requiresReason` + link to the condition field |
| hidden by `appliesWhen` | not in the section | — | controller disclosure, overview, review "Not sent" |
| `scope: 'service'` under an environment lens | row, inert | inert | "Same in every environment." |
| unknown `extra` key | "Kept as is" section | none | "This version does not know this setting…" |
| no `service:update` | whole page read-only | none | a page-level `InlineAlert tone="info"` "You can view these settings but not change them." |
| a control type this build does not know | row | none, mono JSON | "Unknown control. It is kept as it is." |

### 20b.9.3 Unknown keys and refused fields

`extra` is grouped at the bottom under **Kept as is**, `Disclosure` collapsed by default,
one row per key: dotted key (mono), value (`CodeBlock` for objects, `MonoId` for ids),
`Badge` "Unknown to this version", and the sentence. These keys are **never** in the
patch; the reducer has no action that can produce them, and `patch.ts` filters `set` against
`specs`. A refused field is the same rendering with a different badge and reason — it stays
in its section because its absence would look like a bug, and because a future release gives
it a consumer.

---

## 20b.10 Component inventory and file layout

### 20b.10.1 Reused as-is

| Piece | Primitive | File |
|---|---|---|
| Page frame, header, tabs | `PageFrame`, `PageHeader` | `packages/ui/src/dashboard/layout/page-frame.tsx`; used by `apps/dashboard/src/app/(app)/services/[serviceId]/_components/service-frame.tsx` |
| Panel/section rhythm | `Panel`, `Section`, `Stack`, `Grid`, `Cluster` | `packages/ui/src/dashboard/layout/panel.tsx`, `layout/stack.tsx` |
| Field wiring | `Field` (one addition, below) | `packages/ui/src/dashboard/input/field.tsx` |
| Text control | `TextInput`, `Textarea` | `packages/ui/src/dashboard/input/text-input.tsx` |
| Select control | `Select` | `packages/ui/src/dashboard/input/select.tsx` |
| Boolean | `Switch` | `packages/ui/src/dashboard/input/switch.tsx` |
| Multi-select/map rows | `Checkbox` | `packages/ui/src/dashboard/input/checkbox.tsx` |
| 2–4 choice control + show filter | `SegmentedControl` | `packages/ui/src/dashboard/input/segmented-control.tsx` |
| Search | `SearchInput` | `packages/ui/src/dashboard/input/search-input.tsx` |
| Buttons | `Button`, `IconButton` | `packages/ui/src/dashboard/input/button.tsx`, `input/icon-button.tsx` |
| Sub-editors (map/list/rows on a phone) | `Sheet`, `SheetContent` | `packages/ui/src/dashboard/overlay/sheet.tsx` |
| Inline secret create (optional path) | `FormSheet` | `packages/ui/src/dashboard/overlay/sheet.tsx` |
| Discard-all and irreversible confirm | `ConfirmDialog` | `packages/ui/src/dashboard/overlay/confirm-dialog.tsx` |
| Provenance ladder, editors | `Popover`, `Tooltip` | `packages/ui/src/dashboard/overlay/popover.tsx`, `overlay/tooltip.tsx` |
| Blocked / notices / restored draft | `InlineAlert`, `Banner` | `packages/ui/src/dashboard/feedback/inline-alert.tsx`, `feedback/banner.tsx` |
| Empty, failed reads | `EmptyState`, `ReadError`, `NotChecked` | `packages/ui/src/dashboard/feedback/*` |
| Skeleton | `Skeleton`, `SkeletonCard` | `packages/ui/src/dashboard/feedback/skeleton.tsx` |
| Matrix views | `DataTable` | `packages/ui/src/dashboard/data/data-table.tsx` |
| "Stays the same" | `KeyValueList` | `packages/ui/src/dashboard/data/key-value-list.tsx` |
| Counts and badges | `Badge`, `CountBadge` | `packages/ui/src/dashboard/data/badge.tsx` |
| Units in copy | `Bytes`, `Duration`, `Num` | `packages/ui/src/dashboard/data/quantities.tsx` |
| Collapsible groups | `Disclosure`, `Accordion` | `packages/ui/src/dashboard/misc/disclosure.tsx` |
| Shortcut list | `Kbd`, `Shortcut`, `VisuallyHidden` | `packages/ui/src/dashboard/misc/kbd.tsx`, `misc/visually-hidden.tsx` |
| Instance switch | `InstanceScope` | `apps/dashboard/src/app/(app)/services/[serviceId]/_components/instance-scope.tsx` |
| State words | `describeState`, `StateMarker`, `RULE_CLASS` | `apps/dashboard/src/domains/tree/components/settings/describe-state.ts`, `state-marker.tsx` |
| Ladder body | `LadderPopover` | `.../settings/ladder-popover.tsx` |
| Number and size inputs, save bar | `NumberField`, `QuantityField`, `UnsavedBar` | `apps/dashboard/src/domains/service-config/fields.tsx` |
| Option and value words | `optionLabel`, `describeValue`, `short` (`spec-model.ts`); `summarise`, `usesSheet` (`value-editor.tsx`) | `.../settings/spec-model.ts`, `.../settings/value-editor.tsx` |
| Reason line | `Reason` | `.../settings/reason.tsx` |
| Empty choices panel | `EmptyChoices` | `.../settings/value-control.tsx` (extract to `controls/empty-choices.tsx`) |

### 20b.10.2 Added, and why

| Piece | File | Why it cannot be reused |
|---|---|---|
| `Field` gains `announceError` | `packages/ui/src/dashboard/input/field.tsx` | one alert rule (§20b.8.3); the current hardcoded `aria-live="polite"` double-announces beside the summary |
| `DraftProvider` + reducer | `domains/service-settings/draft.ts` | the existing controls commit to the server per field; the review sheet needs one batch |
| `patch.ts` | `domains/service-settings/patch.ts` | draft → `{ set, unset }`, unchanged-on-net omitted (doc 20 lists this file) |
| `validate.ts` | `domains/service-settings/validate.ts` | one issue list from the shared evaluator, mapped to rows/cells/buckets; the page cannot call `issuesOf` per control without rendering a second source of truth |
| `SettingRow` | `domains/service-settings/row.tsx` | `setting-line.tsx` commits immediately and reads the local tree; the row must read `provenance` and write the draft |
| `ControlDispatcher` + `controls/*` | `domains/service-settings/control.tsx` | split the 640-line `value-control.tsx` switch; each editor needs draft semantics and `aria-labelledby` |
| `RowsEditor` | `domains/service-settings/rows-editor.tsx` | no `rows` control exists; reorder, identity, `uniqueBy`, per-cell issues (doc 20 lists this file) |
| `ListEditor` | `domains/service-settings/controls/list.tsx` | `string[]` is a map/textarea today; chips with per-item errors do not exist |
| `SecretControl` | `domains/service-settings/controls/secret.tsx` | references with a managed picker and presence-only errors |
| `RowsOrder` helpers | `domains/service-settings/rows-order.ts` | move up/down/insert/remove with focus targets, pure and testable |
| `ProvenancePanel` | `domains/service-settings/provenance.tsx` | `LadderPopover` re-renders from `buildLadder(state…)`; this renders `provenance.layers` + `derivedFrom` + computed notes |
| `ErrorSummary` | `domains/service-settings/errors.tsx` | one alert, jump-to-focus, dedupe by path; nothing in the kit owns "N problems + links" |
| `ReviewSheet` + `impact.ts` | `domains/service-settings/review-sheet.tsx`, `impact.ts` | the report renderer (grouping, caps, confirmations, stale) is new; `impact.ts` is the pure report→groups mapper |
| `useUnsavedGuard` | `domains/service-settings/unsaved.ts` | no `beforeunload`/anchor interception exists (`useDirtyGuard` in doc 17 is not implemented) |
| `draft-storage.ts` | `domains/service-settings/draft-storage.ts` | etag-keyed `sessionStorage` mirror, restore/drop rules |
| `useServiceSettings` | `domains/service-settings/use-service-settings.ts` | the read model, the impact query and the two patches with etag/impact hash (doc 20 lists this file) |
| `useSettingsRegistry` | `domains/service-settings/schema.ts` | `services.settingsSchema` with the `SETTING_SPECS` fallback, no hand-ported copy (doc 20 lists this file) |
| `SettingsNav` | `domains/service-settings/nav.tsx` | `settings-page-nav.tsx` is keyed to `VisiblePage`; the new nav needs section counts and `?section=` |
| `Announcer` | `domains/service-settings/announcer.tsx` | one polite region with named events (§20b.8.4) |
| `SettingsToolbar` | `domains/service-settings/toolbar.tsx` | instance + search + show in one row with the mobile split |
| `search.ts` | `domains/service-settings/search.ts` | label/hint/key match, hidden-row inclusion, `show` predicates, "N of M" |
| `secret-sheet.tsx` | `domains/service-settings/secret-sheet.tsx` | `FormSheet` for a new secret reference so the draft is not abandoned (falls back to the Variables link when the procedure is not exposed) |

### 20b.10.3 File layout

```
apps/dashboard/src/domains/service-settings/
  index.ts                     public surface (SettingsView)
  api.ts                       read-model types re-exported from the contract; zod parse
  schema.ts                    useSettingsRegistry (server schema + SETTING_SPECS fallback)
  use-service-settings.ts      read query, impact query, save mutations
  draft.ts                     reducer, buckets, dormant, baseline, invariants
  draft.spec.ts                set/unset/revert/variant/scope bucket
  patch.ts                     toPatch(draft) → service/environment patches
  patch.spec.ts                unchanged omitted; null never sent; dormant dropped
  draft-storage.ts             sessionStorage mirror + etag restore rules
  search.ts                    matchesQuery, filterPredicate, countLabel
  search.spec.ts
  validate.ts                  issuesOf over the merged draft; issue→row mapping
  validate.spec.ts             error lands on path; unique on second row; pair notes
  impact.ts                    report → ordered groups, caps, "not sent" lines
  impact.spec.ts
  form.tsx                     SettingsView: nav + sections + rows + save bar
  toolbar.tsx                  instance + search + show + counts
  nav.tsx                      sections with counts; mobile Select
  section.tsx                  section wrapper: h3, anchor, meta, revert section
  row.tsx                      SettingRow: label/hint/state/control/actions
  control.tsx                  dispatcher by control.type
  controls/
    text.tsx number.tsx quantity.tsx duration.tsx toggle.tsx
    select.tsx multiselect.tsx secret.tsx map.tsx list.tsx
    empty-choices.tsx          extracted from value-control.tsx
  rows-editor.tsx              rows control: add/remove/reorder/unique/min/max
  rows-order.ts                pure move/insert/remove with focus targets
  rows-order.spec.ts
  provenance.tsx               provenance popover + "Use inherited value"
  errors.tsx                   ErrorSummary + jump/focus
  review-sheet.tsx             Sheet: groups, caps, confirmations, blocked, stale
  review-sheet.spec.tsx
  unsaved.ts                   beforeunload + anchor interception + confirm dialog
  announcer.tsx                one polite live region, named events
  mobile.tsx                   narrow-only compositions (row card, save bar)
  skeleton.tsx                 first-read skeleton inside ServiceFrame
```

Route files:

```
apps/dashboard/src/app/(app)/services/[serviceId]/settings/page.tsx        client; ServiceFrame + SettingsView
apps/dashboard/src/app/(app)/services/[serviceId]/settings/loading.tsx     null (the shell paints the skeleton)
apps/dashboard/src/app/(app)/services/[serviceId]/settings/error.tsx       segment error boundary, retry in place
```

The page does not import `domains/tree/store` for settings; only `useServiceRoute` (the
project id) and `ServiceFrame`. That is the structural fix for the FK defect in doc 20
§20.1.4: this page has no `setSetting(state, nodeId, …)` path at all.

---

## 20b.11 Browser acceptance scenarios

Harness: `qa/run.mjs`, case format in `qa/cases.mjs` (steps: `goto`, `click`, `fill`,
`choose`, `toggle`, `fillIn`, `reload`, `wait`, `press`, `assertText`, `assertNoText`,
`assertPath`, `waitForText`, `assertDisabled`, `assertEnabled`, `capturePath`, `apiGet`).
Register as `qa/cases/settings.mjs`. Every case starts from a created service; reuse the
existing `CREATE-SERVICE-01` capture of `serviceId`.

Two harness additions are required and are a few lines each:

- `apiPatch(page, path, body)` beside `apiPost` — to move the etag from outside the page.
- `assertFocused(page, name)` — the accessible name of `document.activeElement`, or its
  nearest `[data-setting-key]`; the error-summary case needs it.

The harness has no JSON assertion step; these cases assert what the browser shows and use
`apiGet` only as a read-model smoke check. The executable version of each case is a step
array in the same shape as `qa/cases/data.mjs`; the block below is that array in readable
form.

```
SETTINGS-01  conditional show/hide
  pre: service builds with the Dockerfile builder
  steps: goto /services/{{serviceId}}/settings?section=build
         choose 'Builder' 'Docker Compose'
         wait 700
  assert: assertText 'Compose file'
          assertNoText 'Dockerfile path'
          assertText 'hidden by this choice'
          assertText 'Hidden because Builder is Docker Compose'
         apiGet /services/{{serviceId}}/settings

SETTINGS-02  inherited lock
  pre: the project group locks runtime.replicas at 2
  steps: goto /services/{{serviceId}}/settings?section=runtime
         click 'Where Replicas comes from'
  assert: assertText 'Locked by'
          assertText 'Only'
          assertNoText 'Revert Replicas'
          assertText '2'
         apiGet /services/{{serviceId}}/settings

SETTINGS-03  rows editing, uniqueness, reorder
  steps: goto /services/{{serviceId}}/settings?section=build
         click 'Add row'
         fill 'Name, row 1' 'POSTGRES_URL'
         fill 'Value, row 1' 'postgres://db'
         click 'Add row'
         fill 'Name, row 2' 'POSTGRES_URL'
         press Tab
  assert: assertText 'already used by row 1'
         click 'Review and save'
         assertDisabled 'Save 1 change'
         click 'Cancel'
         click 'Remove row 2, POSTGRES_URL'
         click 'Add row'
         fill 'Name, row 2' 'REDIS_URL'
         fill 'Value, row 2' 'redis://cache'
         click 'Move row 2 up'
  assert: assertText 'REDIS_URL moved to row 1'      (announcer text is in the DOM)
         click 'Review and save'
  assert: assertText 'Review 1 change'
          assertEnabled 'Save 1 change'

SETTINGS-04  environment override
  pre: the service participates in production and staging
  steps: goto /services/{{serviceId}}/settings?section=runtime
         click 'Production'                        (InstanceScope chip)
         fillIn 'Replicas' '3'
         click 'Review and save'
         click 'Save 1 change'
  assert: assertText '1 setting saved'
          assertText 'Applies to production only'
         reload
  assert: assertText '3'
         click 'All instances'
  assert: assertText '2'                           (service value unchanged)
         click 'Staging'
  assert: assertText '2'                           (staging keeps the inherited value)

SETTINGS-05  blocked save
  steps: goto /services/{{serviceId}}/settings?section=runtime
         choose 'Runner' 'Kubernetes'
         click 'Review and save'
  assert: assertText 'Blocked'
          assertText 'Kubernetes is not available'
          assertDisabled 'Save 1 change'
         click 'Fix'
  assert: assertFocused 'Runner'                   (focus returned to the row)

SETTINGS-06  stale settings conflict
  steps: goto /services/{{serviceId}}/settings?section=runtime
         fillIn 'Replicas' '4'
         apiPatch /services/{{serviceId}}/settings
                  { set: { 'runtime.replicas': 5 } }
         click 'Review and save'
         click 'Save 1 change'
  assert: assertText 'changed in another tab'
          assertText 'Reload and keep my changes'
         click 'Reload and keep my changes'
  assert: assertText 'Also changed in the other tab'
          assertText 'Replicas'
         click 'Take theirs'
  assert: assertText '5'

SETTINGS-07  reload persistence
  steps: goto /services/{{serviceId}}/settings?section=health
         fillIn 'Health check timeout' '12'
         reload
  assert: assertText 'Restored unsaved changes from this session'
          assertText '12'
          assertText '1 unsaved'
         click 'Discard'
         click 'Discard 1 change'
  assert: assertText '10'                          (the saved value is back)

SETTINGS-08  cross-field error lands and blocks
  steps: goto /services/{{serviceId}}/settings?section=health
         fillIn 'Health check timeout' '45'
         click 'Review and save'
  assert: assertText 'The timeout must be shorter than the interval (30 s).'
          assertFocused '1 setting needs attention'
          assertText '1 setting needs attention'
         click 'Health check timeout'
  assert: assertFocused 'Health check timeout'
         fillIn 'Health check timeout' '9'
         click 'Review and save'
  assert: assertText 'Review 1 change'
          assertEnabled 'Save 1 change'

SETTINGS-09  union switch keeps the draft honest
  steps: goto /services/{{serviceId}}/settings?section=source
         fillIn 'Branch' 'release/2.0'
         click 'Container image'                   (the source.kind segmented control)
  assert: assertNoText 'Branch'
          assertText 'Container image'
          assertText '1 draft change is not being sent'
         click 'Review and save'
  assert: assertText 'Not sent'
          assertText 'Source kind is Image'

SETTINGS-10  unknown key is read-only and preserved
  pre: the service row carries an extra settings key written by a newer server
  steps: goto /services/{{serviceId}}/settings
         click 'Kept as is'
  assert: assertText 'This version does not know this setting'
          assertNoText 'Review and save'
          apiGet /services/{{serviceId}}/settings
```

Seed and sequencing: cases that lock a setting (02) run on the owned group and unlock in the
same case. Cases 05 and 06 change the runner and the etag, so they run last and restore the
runner to `compose`/`manual` before the next file. Case 07 must run after 04 has saved a
production overlay, so the restored draft is visibly production-scoped.

Unit specs, colocated (Vitest, repo convention):

| File | Asserts |
|---|---|
| `draft.spec.ts` | set→unset, revert to saved removes the path, variant switch moves edits to `dormant` and back, scope bucket is never crossed |
| `patch.spec.ts` | only edited paths are sent; `null` is never sent; `dormant` is dropped; a refused key is filtered |
| `validate.spec.ts` | `path` decides the row; `unique` attaches to the later row; a pair note names the other bound; hidden fields are skipped |
| `impact.spec.ts` | severity → group, fixed group order, 8-row cap + expansion, blocked always expanded, confirmations carry the `impactHash` they were signed for |
| `review-sheet.spec.tsx` | Save disabled when blocked or unacknowledged; a new report resets acknowledgements; the stale-etag dialog offers rebase |
| `rows-order.spec.ts` | move/insert/remove return the next focus target; min/max are refused, not clamped |
| `search.spec.ts` | hidden rows match and keep their reason; `show=changed` counts draft edits; "N of M" uses visible rows |

---

## 20b.12 What this changes in existing screens, tests and links

| Existing | Change |
|---|---|
| `apps/dashboard/src/domains/tree/components/settings-editor.tsx` + the `settings/*` panel | retired for services; the group settings screen keeps the tree editor until group settings join the registry |
| `.../settings/setting-line.tsx` | its row anatomy and keymap move into `row.tsx`; the immediate-commit path is deleted for services |
| `.../settings/value-editor.tsx` | its popover/sheet rule (`usesSheet`) and summarise helpers are reused; "changes save as they are made" becomes "changes go to the draft" |
| `domains/service-config/fields.tsx` | `useDraft` is superseded by the page draft; `UnsavedBar` becomes the `SaveBar` base; `NumberField`/`QuantityField` stay |
| `.../settings/by-environment.tsx` | becomes read-only and reads the read model |
| `.../settings/pages.ts` | replaced by registry sections + `nav.tsx`; `?section=releases` maps to `release` |
| QA `ecommerce.mjs` ("Releases and approvals", "Canary", "Saved"), `enterprise.mjs` (`?section=ownership`) | labels and the per-row "Saved" tick change; those steps move to `SETTINGS-*` or assert the new save bar |
| `qa/cases.mjs` | registers `SETTINGS_CASES` from `./cases/settings.mjs` |
| `docs/architecture/17-console-contracts.md` | gains one line: `Field.announceError` (`polite` default, `none` when a page owns the alert), used by every settings row |

---

## See also

- [20 — Service settings model](./20-service-settings-model.md): registry, resolver, patch
  semantics and the API this page reads.
- [21 — Settings diff and impact engine](./21-settings-diff-engine.md): the report the sheet
  renders, its groups and the stale-preview contract.
- [17 — Console contracts](./17-console-contracts.md): URL grammar, page frames, dialog
  tiers, capability gates, focus and panes.
- [16 — Web data](./16-web-data.md): the query, hydration and refetch rules the page uses.
- `apps/web/UI-PRINCIPLES.md`: the review bar.
