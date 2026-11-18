# Wave 4 — the exhaustive second pass

Wave 3 decided the *shape* of the rework: the Bench Instrument language, 4 job
groups, 14 rail rows, the page map, the deletion list, ~70 capabilities.

Wave 4 does the opposite thing on purpose. It goes **route by route and
primitive by primitive**, at the level of the individual control, and records
what wave 3 could not see from the area level: the label that lies, the table
that has no sort, the dialog that has no cancel, the page whose loading state
moves the layout, the number with no unit, the dead link.

That is a different plan, not a repeat:

| | Wave 3 | Wave 4 |
|---|---|---|
| Unit | area / journey | route / primitive act |
| Question | what should this area be? | what is wrong with this exact screen, control by control? |
| Output | proposal | specification + defect ledger |
| Depth | 100–180 lines per area | every route, every dialog, every table, every field |
| Overlap rule | — | may not re-propose a wave-3 decision; it must cite it and go deeper |

## Method

1. Read `wave-3/REWORK.md`, `DELETE.md`, `PLAN.md` first. Anything already
   decided there is **settled** — do not reopen it.
2. Open the real files. Count things. Cite `file:line` for every claim.
3. Enumerate exhaustively inside the lens: all N routes, all N dialogs, all N
   columns, all N error branches.
4. Write the target specification for what you inspected, then the defect ledger,
   then only the *new* features wave 3 did not name.

## Output shape (six parts, per slice)

1. **Scope & method** — what was enumerated, how many, which files. Counts, not
   adjectives.
2. **Current state, element by element** — the bulk. Tables or lists, one row per
   route / control / column / state, with evidence.
3. **Target specification** — the keep/rewrite/merge/delete decision per element
   and the resulting anatomy (what is on the page, in order).
4. **Defect ledger** — what is broken, mislabelled, unreachable or lying, with
   `file:line` and the user-visible consequence.
5. **New features & actions** — 3–6, only those wave 3 did not propose. Each with
   surface, data need, effort.
6. **Acceptance criteria + cross-slice notes** — testable statements.

## Slices

| # | Slice | Lens |
|---|---|---|
| 01 | Route crawler | every declared route vs every link target; orphans, dead ends, redirect hops |
| 02 | Command center page | element by element, all 4 state variants |
| 03 | Operations trio page | inbox, audit, delivery, incident — every control |
| 04 | Nodes & node detail | 3 tabs, every row action, every band |
| 05 | Network & DNS pages | register, providers, zones, every field |
| 06 | Projects list & project shell | list, overview, sections, settings anchors |
| 07 | Environments ledger & editor | every column, every row menu, every section |
| 08 | Services list & service workspace | masthead, tabs, actions, previews |
| 09 | Configuration ×4 sections | every field, every save, every impact tag |
| 10 | Deployments & run detail | every column, timeline, logs, rollback |
| 11 | Docker engine & containers | bands, list, detail tabs |
| 12 | Images, storage, logs, activity | four surfaces, every action |
| 13 | Analytics page | every control, every chart, every number |
| 14 | Settings, all routes | every row, every field, every link |
| 15 | Access: people, person, roles | every cell, every dialog, every guard |
| 16 | Auth, public, setup, 404 | every screen, every failure branch |
| 17 | Every dialog and sheet | inventory all modals: purpose, cancel, focus, size |
| 18 | Every form and field | label, hint, required, error association, autosave |
| 19 | Every destructive action | confirm policy, typed names, undo, consequence text |
| 20 | Every mutation feedback | success/error/optimistic/pending, fakes |
| 21 | Every table | columns, sort, density, sticky, selection, mobile form |
| 22 | Every filter and search | where state lives, does it reach the API, does it survive |
| 23 | Every chart and number | units, ranges, zero, null, precision, comparison |
| 24 | Time and dates | timestamps, durations, relative time, timezone, retention |
| 25 | Every empty and first-visit state | per route, with the action it offers |
| 26 | Every loading state | skeleton, shift, refetch, streaming, perceived speed |
| 27 | Every error path | 4xx/5xx/timeout/offline/partial per page |
| 28 | Every permission gate | hidden vs disabled vs denied, per role, per page |
| 29 | The link graph | can you get from X to Y; missing back-links; dead ends |
| 30 | Naming and glossary | one term per concept, all 200+ UI strings |
| 31 | Status vocabulary | 7 enums → words → colour, across every surface |
| 32 | Iconography and status marks | meaning, consistency, colour-only encoding |
| 33 | Notification surfaces | bell, toasts, inbox events, email claims, dedupe |
| 34 | Secrets and credentials UX | reveal, copy-once, rotate, mask, log exposure |
| 35 | Export, copy, download | what can leave the product, in what shape |
| 36 | Keyboard and focus per page | tab order, traps, shortcuts, skip, SR landmarks |
| 37 | Theme and contrast per surface | light/dark parity, computed contrast, disabled states |
| 38 | Extreme data | 0, 1, 100, 1000 items per surface; width extremes |
| 39 | Phone, per page | what each route does below 768 px, per route not per journey |
| 40 | Performance budget | reads per route, blocking chains, bundle weight, render cost |

## Rules

- No code changes.
- Do not repeat a wave-3 proposal without adding the detail it lacked.
- Every count is a real count from the tree.
- Every defect names the user-visible consequence, not just the code smell.
- A slice that finds nothing in an area says so and proves it with the count.

## Status

**All 40 slices complete** (7 778 lines). Consolidation is [`AUDIT.md`](AUDIT.md),
and that is the file to work from:

| Part | Contents |
|---|---|
| §1 Census | the reviewable numbers: routes, tables, dialogs, controls, mutations, icons, strings |
| §2 Corrections | 20 places where the measurement contradicts a wave-3 estimate, with the consequence |
| §3 Severity register | P0 data loss/exposure (9), P1 decisions on false information (23), P2 unmet rules, P3 copy |
| §4 Element contracts | route, table, form, dialog, state, icon, colour, phone, keyboard, performance, console |
| §5 Build order | the two constraints wave 3 could not see, and the phase amendments |
| §6 Acceptance | ten checks a reviewer can run against the finished rework |

Nothing here reopens a wave-3 decision. Where a slice disagreed with an earlier
count, the count is corrected and the decision stands.

