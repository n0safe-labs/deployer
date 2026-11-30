# Draft 02: Settings UI, without the accordions

Status: decision-ready draft. No code changed. Scope: the Settings tab of a group and of a service (`apps/dashboard/src/domains/tree/`), plus the folding patterns in the sibling panels.

One sentence: **Settings stop being a list of expanding rows and become a short set of task pages written as sentences, each value editable in place from a small popover, with the environment lens and the 3-state (inherit / override / enforce) always visible and never in the way.**

---

## 1. Critique of the current UI

Sources read: `components/settings-editor.tsx`, `components/settings/{setting-row,section-rail,overview,lens,compare-matrix,value-control,use-setting-editor}.tsx`, `components/uses/uses-panel.tsx`, `components/group-view.tsx`, `catalog.ts`, `packages/ui/src/dashboard/README.md`.

### 1.1 The expanding row (`setting-row.tsx`, `SettingRow` + `RowEditor`)

| Problem | Evidence | Effect |
|---|---|---|
| Two clicks to change anything: open the row, then use the control | `SettingRow` is a `<button aria-expanded>`; the control lives in `RowEditor` | A toggle that could be one click costs two plus a close |
| One row open at a time (`expandedKey` in `settings-editor.tsx`) | `onExpandedChange(expandedKey === key ? null : key)` | You cannot compare or edit two related settings (domain + DNS provider); opening one collapses the other and shifts the page under your cursor |
| Layout jump | `RowEditor` is inserted below the button; `scrollIntoView` is then needed to repair it | Content moves; you lose your place |
| The collapsed row is already overloaded | label + section + reason + value chip + `KindStrip` + `LensChip` + `ProvenanceChip`/"Platform default" + chevron | Up to 6 chips per line. Everything is a chip, so nothing stands out. At 375px it wraps into 3 lines |
| The meaning of the state is split | Value in the chip, origin in `ProvenanceChip`, lock in `Reason`, enforcement only inside the expanded `Switch` "Enforce for everything below" | You must expand a row to learn whether you enforced it |
| Inherit / override / enforce is three different UI idioms | "Reset to inherited" button, a value control, a `Switch` | The cascade model (the product's core idea) is not learnable from the UI |
| Hint text hidden | `spec.hint` only shows when expanded | You cannot scan what a setting does |
| Footgun: "Reset to inherited" and "Use the everywhere value" are different buttons in different places depending on the lens | `RowEditor` | Same intent, two verbs |

### 1.2 The left section rail (`section-rail.tsx`)

- 14 catalog sections minus 2 = 12 rail entries plus "Customised here". That is the schema's taxonomy leaking into navigation. Users do not think "Placement" or "Routing and edge"; they think "where does it run", "who can reach it".
- Sections of one to two settings (`routing`, `variables`, `placement`, `access`, `ownership`) get a whole destination. Opening one shows a single row on a mostly empty page.
- Hidden state: the count chip counts values set *here*, which says nothing about whether the section is what you need.
- Keyboard: one tab stop with arrows is fine, but a rail beside a list beside a search beside a lens bar is four navigation systems on one page.
- Mobile: it becomes a sideways-scrolling chip row (`lg:flex-col` fallback). Twelve chips off screen is undiscoverable.

### 1.3 The page is too long and too many things compete (`settings-editor.tsx`)

Top to bottom before any content: search, "Press / to search" hint, "Applies to" bar with explanatory sentence, optional read-only note, then rail + pane, then a section title, a section hint, a Compare button. Roughly 220px of controls before the first setting.

### 1.4 The lens (`lens.tsx`) fixed the per-row boredom but created new problems

- It is a global mode with weak visibility. In "Staging" every row silently reads and writes a different layer; there is no persistent sign that you are not editing the base value except the bar's own text.
- It is shown even for settings that cannot vary by environment (`runner.nonRoot`? `domains.domain`?). Nothing tells you which can.
- Per row it adds a `LensChip` ("Same as everywhere" / "Overridden for staging") to an already full line, and `KindStrip` icons; the information is right, the density is not.
- Stored in `sessionStorage`, so a lens persists across a navigation to another node and surprises people (it is per node, but returning after a while you edit staging by accident).

### 1.5 Compare matrix (`compare-matrix.tsx`)

A second view of the same data behind a toggle button that disables the row editor. It is the right data shape for one real question ("what differs between environments?"), but it is a mode you must discover per section. It shows a grid for 3 to 8 settings at a time, never the whole group.

### 1.6 Per-panel disclosures (`uses/uses-panel.tsx` line 271)

Each allow-list is a `Disclosure` containing checkboxes. The header of a collapsed disclosure shows only a title and meta, so "which registries may be used below?" needs a click per provider kind (five). This is the same folding problem in the Providers area.

### 1.7 Cross-cutting

| Axis | Today |
|---|---|
| Cognitive load | 12 sections, 6 chips per row, 3 global modes (section/search/compare) plus the lens |
| Hidden state | Enforcement, hint, availability reason partly, "Platform default" vs set |
| Click depth | Change a value: section click, row click, control, (maybe close) = 3 to 4 |
| Scanning | Label left, value in a grey pill, everything else as outlined pills; no sentence structure; values and origins in different positions per row |
| Keyboard | Good start (arrows between rows, `/` for search) but Escape-to-close and focus return are bespoke per row, no shortcuts for the cascade actions |
| Mobile | Chip rails and wrapped chip rows |
| Inheritance readability | Provenance is a chip with a name; the ladder (who set what above me) is not visible without opening the row and even then is only the final winner |

Verdict: the *data model* (provenance, layers, availability, lens) is excellent and must be kept. The *surface* is a form-builder look. We replace the surface, not the model.

---

## 2. Research: what good products do

Observations are from public product behaviour, paraphrased; the borrow column is what we take.

| Product | Pattern | Borrow |
|---|---|---|
| Linear (workspace/team settings) | Short pages by task; each page is a list of labelled rows with the control on the right *always visible* (switch, select); search-first via Cmd-K; no accordions | Controls visible in the row; fewer, task-named pages |
| Vercel (project settings) | One scrollable page per topic ("Build and Deployment", "Domains", "Environment Variables"); each block is a card with a description, the control, and a footer with "Save" and a learn-more link; env-var table with an environment multi-select per row | Cards with description and the action in the footer; environment as a property of the item, not a global mode |
| GitHub (repo and org settings) | Left nav of ~15 groups, long pages; org-level policies with "Allow / Disable / Enforce" semantics and "Policy set by org" banners; a "Danger zone" at the end | Policy semantics (inherit/override/enforce as three words); a danger zone isolated at the end |
| GitLab (group settings) | Each group setting has a lock checkbox "Lock to group / Applied to all subgroups"; inheritance expressed per field | The lock lives next to the field, one checkbox; we generalise to the 3-state |
| Railway | Settings are sentences/blocks in a service panel with inline-editable values (click the value, edit, check); a right-side panel holds the sections; "variables" is a first-class tab | Click the value itself to edit it in place |
| Render | Service settings as titled blocks, each with an "Edit" button that turns the block into a form, then Save/Cancel | Block-level edit with a save bar for multi-field blocks |
| Stripe dashboard | Settings hub as a grid of task cards; detail pages with a sticky "Save" bar showing "unsaved changes"; side sheets to edit a single object | Hub of task cards; side sheet for heavy editors (maps, lists) |
| Notion settings | Modal with left nav, but each page is short with one row per setting (label + description left, control right) | Label+description left, control right as the baseline layout on desktop |
| Apple System Settings | Search-first; every pane is a list of rows with controls visible; "i" popover for detail; no accordions | Search that jumps to and highlights the row; an info popover for the long explanation |
| Cloudflare | Dense tables of rules; "Overview" with a health summary of what is customised; per-setting "Learn more" and plain-language descriptions | Overview of what is non-default; plain-language descriptions |
| Terraform Cloud / Datadog / Okta policy UIs | Diff before apply, "customised only" toggles | Diff summary and "customised only" filter |

### Patterns to borrow, and verdict

| Pattern | Verdict | Where |
|---|---|---|
| Task-oriented pages, 6 to 8, no accordions | Adopt | Section 3 |
| Settings as sentences | Adopt, but only for *state*, not for the whole row; rows keep label + value | Section 4 |
| Control visible in the row (Linear, Notion, Apple) | Adopt for toggles, selects with <=5 options as segmented | Section 4 |
| Click-the-value popover (Railway) | Adopt for everything with a text, number, list or map control | Section 4 |
| Summary cards with inline edit (Stripe hub) | Adopt for the Overview page only | Section 5 |
| Command-style search-first (Apple, Linear) | Adopt; the existing `/` search plus the shell's Cmd-K entries (`setting:<key>` deep links) | Section 7 |
| "Customised only" view | Adopt as the default of Overview, and as a filter on every page | Section 3 |
| Save bar with diff (Stripe, Terraform) | Adopt only for batches (multi-field blocks, enforce changes). Single-value edits save immediately with undo | Section 4 |
| Side sheets | Adopt for maps and lists (variables, middlewares, roles, regions); use the existing `Sheet` | Section 3 |
| Left rail with 12 entries | Drop; replace with 7 task tabs | Section 3 |
| Global "mode" toggles (Compare) | Drop; the matrix becomes a "By environment" view of the same page | Section 4.5 |

---

## 3. Proposed information architecture

### 3.1 Principle

Navigation is by **what the operator wants to do**, not by schema section. Seven pages (a service sees five). Every page fits in one scroll on a laptop (target: 12 rows or fewer, about 700px at 56px per row). No accordion exists anywhere on these pages.

The schema's `section` stays as data (it is used by search results, deep links, stats). Pages map to **sets of sections**, defined in one table (`settings/pages.ts`), so adding a setting needs no UI change.

### 3.2 The pages

Settings tab becomes a page set shown as **SectionTabs-style secondary tabs under the group tabs** (URL: `?tab=settings&page=runtime`). Not a left rail: the group view already has a tab row, and a second nav level in the same form reads as one hierarchy. On phones it is a `Select` ("Page: Runtime and security").

| # | Page | Settings (key) | Count | Group | Service |
|---|---|---|---|---|---|
| 0 | **Overview** | Nothing editable of its own. Cards for what is customised here, what is enforced, what is inherited and from whom, health of the cascade ("3 locked by Acme") | n/a | yes | yes |
| 1 | **Domains and DNS** | `domains.domain`, `domains.dnsProvider`, `domains.issuer`, `providers.registry`? no (see Build). Plus `network.dnsSuffix` only inside a boundary | 3 (+1) | yes | issuer only; host name is shown, not edited |
| 2 | **Build and source** | `providers.gitHost`, `providers.registry`, `source.trigger`, `source.builder` | 4 | yes | yes |
| 3 | **Runtime and security** | `runner.engine`, `runner.restart`, `runner.nonRoot`, `runner.readOnlyRoot`, `placement.regions` | 5 | yes | yes |
| 4 | **Network and routing** | `network.boundary`, `network.stance`, `network.mutualTls`, `network.range`, `network.egress`, `routing.middlewares` | 6 (+1 from #1) | yes | middlewares only (a service is never a boundary; schema hides the rest already) |
| 5 | **Releases and approvals** | `releases.rollout`, `releases.approvals`, (the previews policy summary as one link row to the Previews tab) | 2 | yes | yes |
| 6 | **Variables and secrets** | `variables.vars`, `providers.secretManager` | 2 | yes | yes |
| 7 | **Operations and ownership** | `operations.backups`, `operations.alertChannel`, `ownership.owner`, `ownership.tier`, `access.roles` summary link | 4 | yes | yes |

That is 33 editor keys over 7 pages, 2 to 6 rows each. The longest page is Network and routing (6), well inside one screen. Because pages are this short, there is no need to fold anything.

**Providers allow-lists** (`providers.allow.*`, 5 keys) do not belong in the pages above: they are *policy about what is allowed*, not configuration. They move to **one place**: a "Allowed providers" block at the bottom of the page where the provider is chosen (DNS on Domains and DNS, registry and git on Build and source, secrets on Variables and secrets, alert channel on Operations and ownership). Each block is a single sentence row, "Services below may use [any connected] DNS provider", editing opens a popover with checkboxes. This kills the `Disclosure` per kind in `uses-panel.tsx`, and puts the allow-list next to the thing it constrains. Groups only; services never see them (matches the existing narrowing semantics).

Pages that have no visible settings on a node disappear from the tabs (existing behaviour of `sectionStats`, kept via the availability map).

### 3.3 What moves out of Settings

| Thing | Home | Why |
|---|---|---|
| Environments | Tab **Environments** (exists) | A list of objects with a lifecycle, not settings |
| Previews (9 keys) | Tab **Previews** (exists). Settings page 5 shows a one-row summary linking to it | It is a feature with its own policy and live instances |
| Access (roles, grants, effective access) | Tab **Access** (exists). Settings page 7 shows a one-row link | Grants are people and subjects, not cascading values |
| Uses / providers | The header "uses" chips stay (DNS, registry, git, secrets, alerts) as shortcuts that deep-link to the setting row, which opens its popover | One source of truth: the settings, no parallel editor |
| Manage (rename, move, delete) | Tab **Manage** (exists) | Danger zone, no change |

Tab order of the group view stays: Contents, Graph, Settings, Environments, Previews, Access, Manage. We do not add tabs.

### 3.4 Service settings

A service has 5 pages: Overview, Build and source, Runtime and security, Network and routing (middlewares), Releases and approvals, plus Variables and Operations (as the schema allows). The page set is the same 7, filtered by availability; the same component renders both. The difference is the content of rows (mostly inherited) and the absence of "Enforce".

---

## 4. Proposed row and interaction model

### 4.1 The Setting line (replaces `SettingRow` + `RowEditor`)

A row is **one stable-height line**, never expanding. Desktop layout, 56px high (two text lines allowed):

```
 [state]  Label                         value or control                [ladder] 
          One-line hint, muted
```

- Left: a 3-state **state marker** (see 4.2), then label (14/20, 500) and the hint under it (12/16 muted, one line, truncated; full text in the info popover).
- Right: the **value control or value button** (see 4.3).
- Far right: the **ladder button** (icon `GitBranch`-style "where does this come from"), opens a popover (see 4.4). It is also the place for "Reset" and "Enforce" (4.2).

No chips for origin on the line. Origin is *one phrase* in the sentence under the value (4.6). This replaces `ProvenanceChip`, `LensChip`, `KindStrip`, "Platform default" chip: six chips become one state marker and one phrase.

### 4.2 The 3-state affordance: inherit, override, enforce

One component, `StateMarker`, one glyph plus one word, always visible:

| State | Meaning | Glyph (shape, not color alone) | Word on the line | Group row actions | Service row actions |
|---|---|---|---|---|---|
| Inherited | Value comes from above (or platform default) | hollow ring, dashed left rule | "From Acme" / "Platform default" | Change value (becomes Override) | Change value (becomes Override) |
| Overridden | This node sets it | filled dot, solid left rule in Container green | "Set here" | Reset to inherited; Enforce | Reset to inherited |
| Enforced (here) | This node sets it and locks it below | filled square, Container rule | "Set here. Locked for everything below." | Reset; Stop enforcing | n/a |
| Enforced (above) | A group above locks it | padlock, grey; the control is read-only | "Locked by Acme" | none; ladder shows who can change it | none |

Rules:
- It is one **state machine**, not three controls. The ladder popover (4.4) holds the verbs: `Use inherited value`, `Set a value here`, `Lock for everything below`. Plain words, one per state transition, same position every time.
- Changing a value on an inherited row switches it to Overridden automatically (no separate step). That edit is the override. Undo (4.7) reverts it.
- Enforce is **a deliberate act**: it lives only in the ladder popover, never beside the control, and opens a `ConfirmDialog` only when it would change a value for existing descendants ("3 services below currently differ and will be forced to Railpack").
- The left rule (2px, full row height) carries the state at scanning speed: none = inherited, green = set here, ink = locked. Together with the glyph and word it is not colour alone.

### 4.3 The control: visible when cheap, popover when not

| Control kind | Row shows | Edit |
|---|---|---|
| toggle | the `Switch` itself, right-aligned | one click, saves immediately |
| select/choice with <=4 options | `SegmentedControl` inline | one click |
| select/choice with >4 options, provider selects | a **value button** (value text + chevron) | opens `Popover` with a searchable list and per-choice reasons for disabled options |
| number, duration | value button | popover with the input, unit and the min/max hint |
| text with format (domain, CIDR, pattern) | value button (mono for machine text) | popover with `TextInput`, live validation, Enter saves, Escape cancels |
| list (middlewares, regions, allow-lists) | value button showing "3 middlewares" | `Sheet` for reorderable lists; `Popover` for plain checklists <= 8 items |
| map (variables, roles) | value button showing "12 variables, 2 inherited" | `Sheet` (it is the only truly heavy editor; the Variables page is mostly this one sheet and a table preview) |

All of these reuse `value-control.tsx` (640 lines): its typed controls move *into* the popover/sheet bodies. Nothing about validation or option sources changes. The row simply stops being the editing surface.

Disabled with reason (availability rules): the control renders dimmed and read-only and the reason becomes the row's phrase in the place of the origin: "Needs a domain first. [Set a domain]" with a link that scrolls to and focuses the dependency row on the same page (or opens the right page). A reason is always a sentence plus the fix when one exists; never a tooltip-only fact.

### 4.4 The ladder (inheritance made readable)

Hover or focus on the state marker (or the ladder icon, or press `i`) shows a popover, same content for mouse and keyboard:

```
 Builder
 ─────────────────────────────
  Platform default        Railpack
  Acme                    Dockerfile      locked
  Payments  (parent)      (not set)
  api  (this service)     (not set)
 ─────────────────────────────
  In effect: Dockerfile, from Acme. Locked: cannot be changed below Acme.
  [ Ask Acme owners ]               
```

- It lists every level from platform to this node, one line each, the winner in bold. For `merge` settings it lists what each level adds.
- "Locked" tag on enforcing levels.
- The actions are in the footer: `Set a value here` / `Use inherited value` / `Lock for everything below`.
- This is the only place the cascade is explained in full. Nothing is hidden in a collapsed row.

### 4.5 "Applies to": the environment lens, without the bar

Goal: no global mode bar; the page header shows a **single compact pill**; per-setting "vary by environment" appears only when meaningful.

1. **Header pill** at the right of the page header, same height as other tab controls: `[ Everywhere v ]`. It is a `Select`-popover listing Everywhere + environment kinds the node sees. Default Everywhere. Shown only if the node sees at least one environment (existing `lensKinds`).
2. **Visible differs-indicator**: next to the pill, when the current page has settings whose value differs by environment, a quiet text button: "3 differ by environment" which opens the **By environment** view (below). When 0, nothing is shown, so the common case is empty of noise.
3. **While a lens is active** (not Everywhere), three things change, so it is never silent: the pill is filled in Safety orange? No: orange means in motion. It uses Container green fill with the environment name ("Staging"); the page gets a 2px top rule in the same green; and each row's state phrase is prefixed ("Staging: Dockerfile, set here" or "Staging follows everywhere"). A sticky one-line note at the top: "You are editing values for staging. [Back to everywhere]".
4. **Per-setting "vary by environment"**: only for settings the schema marks as `envScopable` (needs a flag in the schema; today any key can have a scoped layer, in practice 10 or so make sense: builder, trigger, rollout, approvals, engine, restart, backups, alert channel, tier, variables). On those rows the ladder popover has one more action, "Use a different value in some environments", which sets the lens to that environment and focuses the row. Rows that are not scopable do not offer it, and under a lens they read "Same in every environment" and are read-only. This answers "boring to choose an environment on every section": you choose it zero times, until you actually want a variation, then in one click from the row you care about.
5. **By environment view** (replaces the Compare matrix button): a toggle in the page header, `[ List | By environment ]` as a `SegmentedControl`, shown only when step 2's count > 0. It renders the same page as a table: rows = settings of this page, columns = Everywhere + each kind, cells = value (clickable to edit, same popover), a cell that differs from Everywhere gets the "set here" marker. It is the same data shape as `CompareMatrix`, but promoted from a hidden button to one half of a segmented control, URL-backed (`?view=env`), and available at page level instead of section level.

The lens is stored in the URL (`?env=staging`), not `sessionStorage`, so it is shareable, back-button safe, and reset on leaving the node.

### 4.6 Sentences

Rows use two lines, and the **second line is a sentence**, built by one pure function `describeState(spec, state)`:

- "New services build with Railpack. From Acme."
- "Set here. Locked for everything below."
- "Locked by Acme. Only Acme owners can change it."
- "Platform default."
- "Staging follows everywhere. Builds with Railpack."

We do not rewrite the label into a sentence ("New services build with [Railpack]") for the control line: it would require a sentence template for each of 42 settings in the schema and breaks the search, translations and control alignment. We use sentences for the *state*, where words beat chips; labels stay labels. (If the owner wants full settings-as-sentences later, `spec.sentence` can be added to the schema without UI work: the row prints it when present. See open question 3.)

### 4.7 Save model and undo

- Single-value edits **save on commit** (toggle click, segmented click, popover Enter or "Done"), as today.
- After a save, a toast with **Undo** for 8s (`notify` with action), replacing the per-row "Saved" label. Undo restores the previous own value or reset-to-inherited exactly. The row also shows a 1.5s "Saved" checkmark.
- Multi-field edits (domain + DNS provider, rollout + approvals) are not batched in the UI; the dependency is expressed by availability rules, which already re-enable dependent rows as the first saves.
- **Save bar only for sheets** (variables, middlewares): `FormSheet` with Cancel and "Save variables", a diff summary line ("2 added, 1 changed").
- Enforce and bulk "Reset all on this page" are the only confirm-gated actions.

### 4.8 Keyboard model (summary; full spec in section 7)

`/` focuses search. `j/k` or Up/Down moves between rows. `Enter` or `e` opens the editor for the focused row. `i` opens the ladder. `r` resets (with undo). `l` toggles lock (group). `Escape` closes a popover and returns focus to the row. `[` and `]` previous/next settings page. `g e` opens the environment pill.

---

## 5. Page layouts (wireframes)

Widths: desktop 1280 max content, mobile 375. `○` inherited, `●` set here, `■` locked here, `🔒` is drawn as `[L]` below to stay ASCII; the real glyph is the Lucide `Lock`.

### 5.1 Group Settings: Overview (`Acme / Payments`)

```
┌ Payments ───────────────────────────────────────────────────────────────────┐
│ Contents  Graph  [Settings]  Environments  Previews  Access  Manage          │
├──────────────────────────────────────────────────────────────────────────────┤
│ Overview  Domains and DNS  Build  Runtime  Network  Releases  Variables  Ops │
│ ───────                                          [ Everywhere v ]  [Search /]│
│                                                                              │
│  What this group customises                                                  │
│  ┌──────────────────────────┐ ┌──────────────────────────┐ ┌──────────────┐ │
│  │ Set here           7     │ │ Locked by this group  2  │ │ From above 24│ │
│  │ ● Builder  Dockerfile    │ │ ■ Refuse root   on       │ │ Acme 19      │ │
│  │ ● Rollout  Canary        │ │ ■ Approvals     on       │ │ Platform 5   │ │
│  │ ● Backups  Daily         │ │                          │ │ [See all]    │ │
│  │ + 4 more     [Open]      │ │ Affects 12 services      │ │              │ │
│  └──────────────────────────┘ └──────────────────────────┘ └──────────────┘ │
│                                                                              │
│  Locked by a group above (3)                                                 │
│   [L] Mutual TLS is required. Locked by Acme.                    [ Why ]     │
│   [L] Alerts go to #ops. Locked by Acme.                         [ Why ]     │
│                                                                              │
│  Jump to                                                                     │
│   Domains and DNS  Domain: pay.acme.dev                          3 settings  │
│   Build and source Builder: Dockerfile                           4 settings  │
│   Runtime ...                                                                │
└──────────────────────────────────────────────────────────────────────────────┘
```

Three summary cards only (set here, locked by this group, from above). "Set here" lists values with the edit popover usable in place (click the value). "Jump to" is a plain list of the six task pages with their key facts; it replaces the rail as the way in.

### 5.2 One page: Runtime and security (group view, lens Everywhere)

```
┌ Settings › Runtime and security ───────────────── [ Everywhere v ] [ Search /]┐
│                                          2 differ by environment  [List|By env]│
│                                                                               │
│ ┃ Engine                                      [ Auto v ]                  (i) │
│ ┃ Where runners execute.                                                      │
│   Platform default.                                                           │
│ ──────────────────────────────────────────────────────────────────────────────│
│ ┃● Restart policy                       [ on-failure | always | never ]   (i) │
│ ┃ What happens when a process exits.                                          │
│   Set here.                                                                   │
│ ──────────────────────────────────────────────────────────────────────────────│
│ ┃■ Refuse to run as root                                  [ on  (o)]       (i) │
│ ┃ Fails the start when the image would run as user 0.                         │
│   Set here. Locked for everything below.                                      │
│ ──────────────────────────────────────────────────────────────────────────────│
│ ┃○ Read-only root filesystem                              [ off (o)]       (i) │
│ ┃ Only volumes and temporary folders are writable.                            │
│   From Acme.                                                                  │
│ ──────────────────────────────────────────────────────────────────────────────│
│ ┃  Regions                               eu-west, eu-central  >           (i) │
│ ┃ Where copies may run.                                                       │
│   Adds up with Acme: eu-west + this group: eu-central.                        │
│                                                                               │
│ Reset 1 value on this page                                                    │
└───────────────────────────────────────────────────────────────────────────────┘
```

`┃` is the 2px state rule (green when set here, ink when locked, absent when inherited). Hint and state sentence are two lines; the row stays 56 to 72px. No expanding.

Popover opened on "Engine":

```
          ┌ Engine ─────────────────────────┐
          │ ( ) Auto                        │
          │ (•) Docker                      │
          │ ( ) Swarm     Needs a cluster.  │
          │ ─────────────────────────────── │
          │ Set here replaces "Platform     │
          │ default" for everything below.  │
          │              [Cancel]  [Done]   │
          └─────────────────────────────────┘
```

### 5.3 A service's Settings (`api`, mostly inherited)

```
┌ api ─ Releases  Logs  [Settings] ...                                          ┐
│ Build  Runtime  Network  Releases  Variables  Operations     [ Everywhere v ]  │
│                                                                               │
│ This service sets 2 values. The rest follows Payments and Acme.  [Show only   │
│                                                    what is set here  (x) ]    │
│                                                                               │
│ ┃● Builder                                      Railpack >                (i)  │
│ ┃ What turns code into an image.                                              │
│   Set here. Payments uses Dockerfile.                  [ Use inherited value ]│
│ ──────────────────────────────────────────────────────────────────────────────│
│ ┃○ Release trigger                               Push >                   (i) │
│   From Payments.                                                              │
│ ──────────────────────────────────────────────────────────────────────────────│
│ ┃[L] Registry                                  registry.acme.dev          (i) │
│   Locked by Acme. Only Acme owners can change it.                             │
└───────────────────────────────────────────────────────────────────────────────┘
```

The service view has a single filter: "Show only what is set here" (a switch, default off on a service with up to 5 overrides, on for a service whose page has more than 8 rows). Inherited rows are fully visible and editable: changing one is how you override. There is no "Enforce" anywhere.

### 5.4 Empty and first-run

First run of a group (nothing set, no domain, no environments):

```
┌ Settings ──────────────────────────────────────────────────────────────────┐
│                                                                            │
│   Nothing is set on Payments yet. Everything follows Acme and the          │
│   platform defaults, which are fine to start with.                         │
│                                                                            │
│   Most groups start here:                                                  │
│    1. Name the domain services below are published under.   [ Set domain ] │
│    2. Choose where new services build from.                 [ Choose git ] │
│    3. Decide who gets alerts.                               [ Set channel ]│
│                                                                            │
│   Or look at what you inherit  >                                           │
└────────────────────────────────────────────────────────────────────────────┘
```

Each button opens the same popover editor in place (no navigation). The three are the schema's `starter: true` flag (new field, optional); falling back to `SUGGESTED_SECTIONS` today. Disappears when any value is set.

### 5.5 Mobile (375)

```
┌─────────────────────────┐
│ ‹ Payments              │
│ Settings                │
│ [ Page: Runtime v     ] │   <- Select, replaces the tab row
│ [ Everywhere v ] [ / ]  │   <- env pill + search icon
│ 2 differ by env         │
│ ─────────────────────── │
│ ┃ Engine                │
│ ┃ Where runners execute │
│   Platform default      │
│   [ Auto            v ] │   <- control under the text, full width
│ ─────────────────────── │
│ ┃■ Refuse root          │
│   Locked for below      │
│   [ on  (o)]            │
│ ─────────────────────── │
```

Rules: label and phrase stack; control moves under, full width, 44px touch target; popovers become bottom sheets (`Sheet` side=bottom); the ladder opens as a bottom sheet; the tab row is replaced by a `Select`; the "By environment" table becomes one card per setting with environment chips.

---

## 6. Visual spec (shipping-yard language)

Tokens come from `apps/dashboard/DESIGN.md` and the UI kit README; nothing new is introduced.

### 6.1 Type and spacing

| Element | Spec |
|---|---|
| Page tab title | Barlow Condensed 600, 20/26 (`font-display text-xl`) |
| Row label | Public Sans 500, 14/20 |
| Row hint | Public Sans 400, 12/16 `text-muted-foreground`, one line, `truncate` |
| State sentence | Public Sans 400, 12/16, ink at 80%; the origin name in 500 |
| Values (machine text: domains, CIDR, patterns) | IBM Plex Mono 13/20 |
| Overview card numerals | Barlow Condensed 700, 28/32; used once per card |
| Row height | 56 minimum, 72 with 2-line state; vertical padding 12; 8px grid |
| Density | Compact is the only density. 12 rows per page max, no setting needs a settings-page scroll on 1440x900 |
| Page rhythm | 24 between blocks (PageFrame), 8 between rows inside a bordered list, one `rounded-lg` panel per page; rows divided by rules, no shadows |

### 6.2 States

| State | Visual | Not colour alone because |
|---|---|---|
| Inherited | no rule; hollow ring glyph; sentence "From X" | glyph + words |
| Overridden | 2px `border-live` rule; filled dot; "Set here" | glyph + words |
| Enforced here | 2px ink rule; filled square; "Locked for everything below" | glyph + words |
| Enforced above | padlock; control read-only, 60% opacity; "Locked by X" | glyph + words |
| Narrowed (an allow-list restricts choices) | choice list shows only allowed ones, and a muted last item "2 hidden by Acme"; sentence "Limited by Acme to 3 registries" | text |
| Disabled (availability) | 60% opacity; sentence = the reason + fix link | text |
| Invalid | `text-fault` message under the field in the popover (role=alert), field border `border-fault`, Done disabled; hazard triangle glyph | glyph + text |
| Saved | 1.5s check "Saved" in `text-live` after the value, plus Undo toast | text |
| Lens active | green top rule on the page and the pill filled with the env name; row sentences prefixed with env name | pill text |

No orange anywhere on settings. Orange means in motion; saving is instant, so a `loading` spinner on the control is the only motion indicator and it uses the neutral tone.

### 6.3 Motion

- Popover/Sheet open and close: 120ms opacity + 4px translate, the kit default.
- State rule and glyph change: instant (no transition).
- "Saved": fade in 150ms, out 300ms after 1.5s.
- Row removal in "Show only what is set here": no animation; the list simply updates.
- Everything is under the global `prefers-reduced-motion` rule; no function depends on animation.

### 6.4 Iconography (Lucide, 16px, 1.5px stroke)

`Lock` (locked above or here), `Circle` (inherited, hollow), `CircleDot`/filled dot (set here), `Square` filled (enforced here) , `GitBranch`? no, use `Waypoints` for the ladder, `Info` for the hint popover, `ChevronRight` for "opens a sheet", `ChevronsUpDown` on selects, kind glyphs from `KIND_ICON`. Icons are never the only carrier of a state (each has a word next to it).

### 6.5 Copy rules

Sentence case. Say what happens, then who decided. Name the group, not "a group above". Verbs on buttons: "Set a value here", "Use inherited value", "Lock for everything below", never "Enforce". Errors: what is wrong, what to do. No "Please", no "Oops". Numbers with units. Present tense.

### 6.6 Twelve sample strings

1. "New services build with Railpack. From Acme."
2. "Set here. Locked for everything below."
3. "Locked by Acme. Only Acme owners can change it."
4. "Platform default. Change it here to set your own."
5. "Adds up with Acme: eu-west. This group adds eu-central."
6. "Needs a domain first. Set a domain" (link)
7. "Limited by Acme to 3 registries. 2 are hidden."
8. "Staging follows everywhere: Dockerfile."
9. "You are editing values for staging. Back to everywhere"
10. "Lock Builder for everything below? 3 services currently differ and will build with Railpack." [Lock builder] [Cancel]
11. "Enter a domain like pay.acme.dev" (invalid)
12. "Nothing is set on Payments yet. Everything follows Acme and the platform defaults." (empty)

---

## 7. Accessibility and keyboard spec

Structure
- The page is a `<main>` with one `h1` (the node name, from the header). The page title is `h2`. Rows are a `<ul>`; each row is `<li>` containing a `<label>` for the control (so the accessible name is the label) and `aria-describedby` pointing at hint and state sentence. Not a `role=grid`; rows are not data cells.
- The state sentence is real text, always rendered. The state glyph is `aria-hidden`.
- Controls inline in the row are native or Radix (`Switch`, `SegmentedControl` which is a `radiogroup`). Value buttons are `<button aria-haspopup="dialog" aria-expanded>` whose name is "Label: value".
- Popovers are non-modal dialogs (`role=dialog`, labelled by the setting name); focus moves in on open, returns to the value button on close. Bottom sheets on mobile are modal dialogs.
- The ladder popover content is a description list (`dl`); it opens on click/Enter on the ladder button, and also on hover and focus with a 300ms delay (hover-only is never required).
- Live region: one polite region for "Saved", "Reset", "Locked" and error counts; undo toast is `role=status` with a real button.

Keyboard
| Key | Action |
|---|---|
| `/` | Focus search (when not typing) |
| Up/Down or `j`/`k` | Move row focus. Roving tabindex: one tab stop per list, Tab leaves the list |
| `Enter` or `e` | Open the editor for the row (popover or sheet); on a toggle, `Space` toggles |
| `i` | Open the ladder |
| `r` | Reset to inherited (with Undo), if the row has an own value and is not locked |
| `l` | Lock/unlock for everything below (group only; confirm dialog if it affects existing values) |
| `Escape` | Close popover, return focus to the row's control; in search, clear |
| `Cmd/Ctrl+Z` | Undo the last change while the toast is open or until navigation |
| `[` `]` | Previous / next settings page |
| `g` then `e` | Focus the environment pill |
| Cmd/Ctrl+K | Shell palette gets entries "Setting: Builder" that deep-link `?page=build&focus=source.builder` and open its editor |

Touch and pointer
- Targets at least 44x44 on touch; 32px minimum on desktop; the whole value button is the target.
- No information lives only in hover.

Visual
- Contrast 4.5:1 for all text including the muted hints (Tarp is specified at 4.5:1 on Paper); state rule contrast 3:1 against the surface.
- Focus ring is the global 2px; rows show the ring on the whole row when any child has focus (`focus-within`) as a quiet outline, so the user knows which row `r` and `l` act on.
- Reduced motion respected; zoom to 200% keeps the control under the text (container query on the row at <520px).

Testing: keyboard-only pass of one full page, screen reader pass (state announced as "Builder, Railpack, set here, locked for everything below" through the description), 375px pass.

---

## 8. Components: build, change, delete

Folder: `apps/dashboard/src/domains/tree/components/settings/`.

### Build

| File | Responsibility |
|---|---|
| `pages.ts` | The page table: id, label, hint, `sections: SectionId[]`, `keys` overrides, order, `onService`. Replaces the section list as the navigation unit (section stays as data). Pure, with a spec |
| `settings-pages-nav.tsx` | The page tabs under the group tabs (SectionTabs look, query param backed) and the mobile `Select` |
| `setting-line.tsx` | The new row: state marker, label, hint, sentence, control slot, ladder button. Replaces `SettingRow`/`RowEditor`. Roving focus, `j/k`, `e/i/r/l` handlers |
| `state-marker.tsx` | The 3-state (plus locked above) glyph + rule |
| `describe-state.ts` | Pure `describeState(spec, resolved, lens, availability)` returning the sentence parts (origin name, lock, reason, fix link). The single place for copy; unit tested with the 12 strings |
| `value-popover.tsx` | `Popover`/bottom-sheet wrapper that renders `ValueControl` with Done/Cancel, validation, Enter/Escape; commits through `useSettingEditor` |
| `list-sheet.tsx` | `FormSheet` for list and map controls with the diff summary line |
| `ladder-popover.tsx` | The inheritance ladder from `resolveSetting` layers + the three actions |
| `env-pill.tsx` | The header pill (replaces `LensBar`), the "differs in N" indicator, and URL state `?env=` |
| `by-environment.tsx` | The matrix view, evolved from `compare-matrix.tsx`, page-level, URL `?view=env`, cells editable via the same popover |
| `overview-cards.tsx` | The three cards and "Jump to" list (replaces `overview.tsx` content) |
| `allowed-providers-row.tsx` | A sentence row for a `providers.allow.*` list, placed on the page of the provider it limits |
| `first-run.tsx` | The empty state with the three starters |
| `use-undo.ts` | Single-slot undo for the last write (restores previous own layer), wired to the toast |

### Change

| File | Change |
|---|---|
| `settings-editor.tsx` | From "search + lens + rail + pane + compare" to header (page nav, pill, search) + page body. Remove `expanded` and `compare` state. 196 lines target under 140 |
| `use-setting-editor.tsx` | Keep. Add `undo` support and return `previous` value; no model change |
| `value-control.tsx` | Keep controls; split into `controls/*.tsx` later only if it grows; add `inline` variant for switch and segmented |
| `lens.tsx` | Keep `KIND_LABEL`, `KIND_ICON`, `lensKinds`, `KindGlyph`; replace `useLens` sessionStorage with URL state; delete `LensBar` |
| `sections.ts` | Keep as data helpers; add `pagesFor(node, visible)` using `pages.ts` |
| `schema/types.ts` + `default-schema.ts` | Optional `envScopable?: boolean` and `starter?: boolean` on `SettingSpec`; served by `groups.schema` like the rest (no dashboard release for new settings) |
| `group-view.tsx` | Settings tab hosts the page nav; remove `?section=` in favour of `?page=` (keep reading `?section=` and map it to a page for old links) |
| `uses/uses-panel.tsx` | Replace the per-kind `Disclosure` with `allowed-providers-row` rows rendered where the provider is chosen; header chips deep-link to the setting |
| `provenance-chip.tsx` | Keep only where used outside Settings (tree lists); the setting line no longer uses it |
| `environments-panel.tsx`, `previews-panel.tsx` | Out of scope except: if they contain `Disclosure`, replace with a flat section (title row + content) and move secondary info to the ladder pattern. Audit separately (see step 4) |

### Delete

`section-rail.tsx`, `LensBar` (in `lens.tsx`), `LensChip` and `KindStrip` (in `setting-row.tsx`), `SettingRowList` and expanding `SettingRow`/`RowEditor`, `overview.tsx`'s tables (replaced), the compare toggle button, `expanded` and `compare` state, the "Press / to search" hint paragraph (the placeholder says it). The `Disclosure` and `Accordion` kit components stay in the kit for non-settings use; we stop using them in tree panels.

---

## 9. Migration: 4 safe steps

Each step ships alone behind the existing tab, keeps all writes going through the same `apply`/`useSettingEditor` path, and can be reverted by one flag (`NEXT_PUBLIC_SETTINGS_V2`, removed after step 4).

1. **Pure model first (no visible change).** Add `pages.ts`, `describe-state.ts`, `use-undo.ts`, the schema flags; specs for page partition (every editor key lands on exactly one page, none lost) and the 12 sentences. Move `?section=` to `?page=` mapping with back-compat. Risk: none; it is data and pure functions.
2. **New row behind the flag, current page structure.** Ship `setting-line`, `state-marker`, `value-popover`, `ladder-popover`, `list-sheet` and render them inside the *existing* rail layout. This replaces the expanding row (the biggest pain) while navigation is unchanged. Compare matrix and lens bar still work. Verify at 1440 and 375, keyboard-only.
3. **New navigation and lens.** Switch the rail for page tabs, add the env pill, the "By environment" view, the Overview cards, first-run, allowed-provider rows (and drop the `uses-panel` Disclosures). Delete rail, `LensBar`, `overview.tsx` tables, compare button. Lens moves to the URL.
4. **Polish and sweep.** Shell palette entries, service-specific defaults ("Show only what is set here"), audit of `environments-panel` and `previews-panel` folding, remove the flag and dead code, update `DESIGN.md` and `group-settings-and-access.md` (the "Environments are a lens" paragraph gains the pill and per-setting variation rules), then run the deployer-audit pass over group and service settings.

---

## 10. Open questions (with recommendations)

1. **Should the page set be fixed in the dashboard or served by the schema?** Recommendation: fixed `pages.ts` now (7 pages, deterministic), with unknown future keys falling into "Operations and ownership"; promote to the schema only when a second client needs it.
2. **Is `envScopable` a schema flag, or can any setting vary by environment?** Recommendation: add the flag; allow only the ten that make sense. Today any key can have a scoped layer, which is how the matrix gets noisy.
3. **Full settings-as-sentences ("New services build with [Railpack]") or label + sentence for state only?** Recommendation: state-only now; add optional `spec.sentence` in the schema later if the owner wants it, since it needs copywriting for 40+ keys and breaks the search and alignment.
4. **Should enforcing require a confirm every time?** Recommendation: confirm only when it changes the effective value of existing descendants (we know the count); silent otherwise, because Undo exists.
5. **Allow-lists on the provider's page (new) or on one "Allowed providers" page?** Recommendation: on the provider's page. Operators think "which DNS provider, and which may be used below" as one decision.
6. **Do services get the full 7 pages or a trimmed set?** Recommendation: same component and page table, filtered by availability; a service ends up with five pages. One mental model, one code path.
