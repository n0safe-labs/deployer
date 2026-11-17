# 34 — Daily ops journey: open → read → decide → leave

Scope: the routine operator morning on this branch's wave-2 code — not an incident, not a
release, not first run. Baseline is read, not run. Slices 12 (band), 27 (inbox), 25 (run),
35 (incident), 05 (rail), 06/40 (saved views) and 39 (keymap) own the surfaces; this slice
audits the **sequence** and adds only what the sequence needs that no single surface owns.

## 1. Modern direction — the morning desk

The console is not a dashboard to browse. It is a desk with one clock, one queue and one
line about what moved since you last sat down. Most mornings nothing is wrong; the design
must be as convincing when quiet as when red.

- **One clock, one count.** The only time on the first screen is `as of 08:41 · refresh 15 s`;
  the only count is `N need you`. Successes are a clause in the brief, never five rows.
- **The queue is the page.** The band states the aggregate; each row is a task with its own
  verb. No KPI strip, no vitals panel, no second list of the same facts (12, 27).
- **The morning is a delta.** "Since Tue 17:40" is a different sentence from "3 open".
  A row count says what exists; the brief says what changed while you were gone.
- **Quiet is a state, not an absence.** "Nothing needs you. Read: approvals, admissions,
  deployments, edge, mesh, 3 nodes. Last change: api succeeded 06:12." No confetti, no `0`.
- **Leave is a verb.** A shift ends with a handover someone else can read, not with a tab
  closed. Today the console has no last step at all.
- **Density.** At 1440×900 the band (~96 px), five queue rows (~52 px) and the change stream
  end above the fold; the routine path never scrolls. At 375 px the band keeps two lines,
  the brief one, and two rows plus "N more in Inbox".

```
┌ Command center ─────────────────────────────  as of 08:41 · ⟳ 15 s ┐
│ ● NEEDS ATTENTION   2 blocking · 1 waiting                         │
│   Since Tue 17:40: 4 runs (1 failed, recovered), 1 node silent     │
├ Needs you ───────────────────────── 3 open · [mine] [all] ────────┤
│ ■ web — latest deploy failed        2 h  [Retry] [Logs] [Run →]    │
│ ▲ Admission: 8 vCPU / 16 GiB        9 h  [Review]                  │
│ ▲ edge degraded                     9 h  [Network]                 │
├ What changed (exceptions first) ───────────── 5 newest · all → ────┤
│ ● web  prod  failed    06:12   ·  ● api  prod  succeeded  05:40    │
└────────────────────────────────────────────────────────────────────┘
```

## 2. Today's walk, target flow and page organisation

### The walk today

| # | Step | What the console does | Cost | Where it breaks |
|---|---|---|---|---|
| 1 | Open the console | Band, onboarding, queue, feed, vitals; nine prefetches. No freshness stamp on the band. | 0 clicks | "Is this current?" is unanswerable; `VitalsPanel` adds a fourth state/fleet figure (`dashboard-view.tsx:209-211`). |
| 2 | Read the state | Band verdict is derived client-side; queue is the BFF's list; the header chip is a third. | 0 | Band can say `healthy` while a blocking approval sits below it (approvals are absent from `platform-verdict.ts`); node silence is in the band but absent from the queue (`derive-attention-items.ts` reads only admissions from nodes). Owned by 12/35, felt here. |
| 3 | See what needs a human | Queue: approvals, admissions, failed latest deploy, edge/mesh. | 0 | Band's "1 of 3 nodes not reporting" is not a link and has no row. The queue's five rows can be all there is, so the state sentence is the only place a silent node appears. |
| 4 | Open the inbox | Only the header bell (or typing `/dashboard/operations`). The rail has no Inbox; "Approvals" under Settings opens the mixed inbox; ⌘K cannot find "inbox". | 1 click | Wrong label, wrong group, no chord. 05 owns the fix; until it lands, the bell is the whole discovery path. |
| 5 | Read a failed deploy | Row → bare `/dashboard/deployments` (100-row window) → find the row → open the run → scroll to logs. | 3 clicks + 2 scans | The href discards service, environment and run id (`derive-attention-items.ts:171`); outside the window the run is not in the list at all (25/35). |
| 6 | Act on an admission | Row → `/dashboard/nodes`; the page is a fleet table with no admission control; `resolveAdmissionRequest` has no caller. | 3 clicks | A true dead end. 13/27 move admissions into the inbox; this slice requires the row to be decidable where it was read. |
| 7 | Check a log directly | Rail Services → service → Logs tab → replica. Tab is `useState`, so the view cannot be linked; an `Events` tab offers a second source. | 4 clicks | `logs-view.tsx:49,125-131`; 23/25/35 own the merge, but the morning path pays for it. |
| 8 | Leave | Close the tab. Opening the inbox already advanced the seen watermark, so the "New" badges clear in the read that reveals them. | 0 | Nothing records what was triaged, and no handover exists. |

### Target flow

1. **Open.** `/` → `/dashboard`. Zero clicks: level word, one sentence, freshness, brief
   ("Since Tue 17:40: …"), then the top five rows. No vitals, no checklist on an established
   install, no success wall.
2. **Read what needs you.** `g i` or the bell → `/operations` with the same rows, full
   filters in the URL, blocking split in the frame. One keyboard move; one click otherwise.
3. **Open the evidence.** A row's primary verb goes to the object, not a list: the exact run
   (`?deploymentId=` until 25 ships `/deployments/[id]`), the admission review sheet, the
   network tab. `l` opens a 50-line log peek without leaving the queue.
4. **Decide.** Retry / rollback / approve / reject / snooze in place, with the confirmation
   the owning slice defines. The row leaves on success; a one-line receipt says what left.
5. **Leave.** `Hand over` (inbox header, ⌘K verb) copies markdown: open blocking rows and
   owners, runs since the watermark, decisions I made, snoozed rows and expiry, unread
   sources. One click, honest truncation.

Budget: **0 clicks to understand, 1 to act, 1 to leave.** A three-item morning is 5–6
clicks total; today's failed-deploy path alone is 3 clicks and two scans.

### Page organisation (no new route)

| Surface | Today | Journey target | Owner |
|---|---|---|---|
| `/dashboard` | Band + queue + feed + vitals + checklist | Band (state + coverage + brief), queue 5 with verbs, exceptions-first stream | 12 |
| `/dashboard/operations` | Exists, unlisted | Rail **Inbox**, `g i`, filters in URL, source of the log peek | 05, 27 |
| `/dashboard/operations/audit` | Under Settings nav | Operations › Audit; handover reads it by time window | 05, 27 |
| `/dashboard/operations/delivery` | Orphan; only an unused component links to it | Reachable from the inbox header and ⌘K; not a daily rail row | 27 |
| `/dashboard/deployments?deploymentId=` | Inline run panel | Stable run target with list context; no `from=` blob | 25 |
| service `Logs` | Local tab, `Events` second source | `?tab=` / one source; peek reuses `LogConsole` | 23, 35 |
| `/dashboard/nodes?tab=capacity` | Param declared, nothing reads it; no admissions | Capacity + admissions live in the inbox; remove the dead param if the tab does not ship | 13 |
| Settings nav `Approvals`, `Audit log` | Two entries, one mislabelled | Deleted; the rail has Inbox once | 05 |
| `/dashboard/webhooks` | Orphan route | Deleted; project rules → project Settings | 05 |

## 3. Destructive actions

| Remove | Why (journey) | Replaced by | Risk / prerequisite |
|---|---|---|---|
| `VitalsPanel` + `Hint` mount (`dashboard-view.tsx:209-211`) | A fleet-ish panel and container figures beside the band give the morning four states and a second "how many" | Nodes › node, Analytics link; 12's one-liners | Per-node figures must exist on `/nodes/[id]` first (12) |
| The second attention derivation (`platform-verdict.ts` items/targets) | Two computations print two counts and disagree; only the headline is read today | 12's thesis from the server queue + node read-state | The band loses local row detail; its evidence line must name every unread source |
| Per-row `New` badge as the only newness signal (`inbox-item-row.tsx:71-73`) | The watermark advances on mount (`inbox-view.tsx:97-103`), so the badge clears in the read that reveals it; nothing survives as "what was new" | The brief, one line with a timestamp | Per-row age/severity remains; keep `New` only if it can outlive the read |
| Generic row verbs "Open deployments" / "Open nodes" | They land on lists and dead ends, not on the thing named | Object verbs: `Open run`, `Review`, `Network`; disabled with a reason when the capability is missing | Needs capability resolution per row (27 already resolves it) |
| Success-first change stream default | Five green rows push the one failure below the fold and make "what changed" a log | Exceptions-first stream + success count in the brief | 12's merged stream is the prerequisite; until then the label stays "Recent deployments" |
| Service `Events` tab on the routine path (`logs-view.tsx:125-131`) | Two timelines for one question; history is 27's and the run's job | Run page (25) and audit (27) | Already proposed by 23/35; ship once, not twice |
| `/dashboard/webhooks` route | Orphan; no rail, palette or inbound link | Project Settings (rules) and Integrations (secret) | 05 owns the move; not a daily-path dependency |

## 4. New features & actions (6)

| # | Feature | Value | Surface | Data / API need | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Operator brief** | "Since Tue 17:40: 4 runs (1 failed, recovered), 1 node silent, 2 cleared" — a delta, not a re-read | second line of the band | `attention.list` output gains `since` (the stored `seenAt`) and a deploy summary from the same read; nodes already read client-side | M | 12 thesis; state service already persists the watermark |
| 2 | **Pasteable handover** | Ends the shift with facts, not memory; the next operator starts from a document | inbox header → sheet; ⌘K verb | current `attention.list` + deployment list + `audit.list` with a `from` filter (27 adds it); no new store | M | 27 audit window; verb palette 39 |
| 3 | **The daily trio as pinned views** | The three morning questions one click away, shareable | rail top + palette | named param maps: `Mine & blocking` (`?severity=blocking&owner=mine`), `Prod failures` (`?status=failed&environment=production`), `Node capacity` (`?tab=capacity`); `deployer.shell.pins` kind `view`, max 3 | S | 06/40 saved-view mechanism; URL filters 25/27 |
| 4 | **Log peek from the row** | Read the last lines where the problem was seen; no navigation, no lost filter | row action and `l`; 50-line sheet → "Full logs" | `deployment.getLogs` (`limit`, `offset`) and the existing container stream; reuse `LogConsole`, never fork | S/M | 20/25 console; 27 row shell |
| 5 | **All-clear receipt** | After the last row clears: what you cleared, what was read, what last changed — the confidence to leave | queue footer after the last blocking row of the session | `attention.sections` + `generatedAt` + `seenAt`; session-only, no writes | S | 12 band, 27 row removal |
| 6 | **Five chords for the morning** | `g i` inbox · `j/k` cursor · `↵` open · `l` logs · `s` snooze · `r` retry, listed under "Daily" on `?` | global + list keymap | none; subset of 39's keymap, one owner | S | 39 |

Deliberately absent: a digest (no scheduler, no `approval.expiring` event), email delivery
(no adapter), assignment by person (owner is a capability), a new page, and a
model-generated morning report — every sentence above projects facts the platform already reads.

## 5. Implementation plan

**P1 — one read, one sentence.** Delete `platform-verdict.ts`'s item derivation and the
vitals mount; band takes level/count/evidence from `attention.list` + the node read and
prints `as of` (`dashboard-view.tsx`, `platform-status.tsx` → `thesis.tsx`). Extend the BFF
output with `since` and `deploySummary` computed in `attention.service.ts` from the deploy
page it already fetches. Test: an approval-only dataset cannot read `healthy`; band count ==
queue count.

**P2 — handoff from the queue.** Give each derived row a real target: run id and filters for
deployments, the review sheet for admissions, the tab for edge/mesh
(`derive-attention-items.ts`, `inbox-item-row.tsx`). Add the log-peek sheet over
`deployment.getLogs`, opened by the row's `Logs` verb and `l`, with `Esc` returning focus to
the row. AC: one click from a failed row to that run; peek shows the last 50 lines and a
"Full logs" link; no second log component.

**P3 — rail, filters and chords.** Land 05's Inbox row and 27's URL filters first, then add
`g i`, the palette keyword `inbox`, and the severity/owner params the trio needs
(`navigation.ts`, `inbox/_models/inbox-view.ts`, `command-palette.tsx`). AC: `g i` works from
any page; ⌘K "inbox" finds it; a filtered URL survives reload and Back.

**P4 — pins.** Reuse 06/40's `?view=` mechanism; seed the three defaults on first run, store
`{kind:'view', href, label}` in `deployer.shell.pins`, cap 3, prune unresolved entries with a
one-line notice (`persisted-state.ts`, `DashboardSidebar.tsx`, palette Pinned group). AC:
three pins open the exact params after reload; a renamed route fails to resolve, not to a
blank page.

**P5 — leave.** `audit.list` gains `from` (27 P4); add `handover-sheet.tsx` and the
`All clear` receipt. Count parity: handover item count == open rows, deploy count == runs
after the watermark, decision count == audit rows by this actor, truncation stated. AC: copy is
valid markdown; a missing capability says "not available to this account", never an empty
section.

**P6 — journey test.** `morning.spec.ts` (Playwright): fixtures empty morning, one failed
deploy, one admission. Assert zero-click understanding, the two one-click decisions, the
peek, the receipt, and the handover counts; run nightly with the existing harness.

## 6. Acceptance criteria

1. Cold open at 1440×900: the first sentence names level, count, freshness and the brief;
   the queue's five rows are visible without scrolling.
2. For one user and one dataset, band count, queue header, bell and inbox badge are equal;
   there is no second derivation in `apps/web`.
3. An approval-only dataset never reads `healthy`; a silent node appears both in the sentence
   and as a row, or the sentence links to the node list.
4. A failed-deploy row opens that run in one click (run id in the URL) and Back restores the
   inbox with its filters.
5. `l` on any deployment row shows the last 50 lines of that run or replica; `Esc` returns
   focus to the row; "Full logs" opens the canonical console, not a copy.
6. Admission rows are decidable where they are read, or their verb is disabled with a stated
   reason; no row lands on a page without the control it names.
7. The three pinned views open their exact URL after reload; an unknown pin is dropped with a
   notice and never renders a dead link.
8. After the last row clears, the receipt names what was cleared, every source read and its
   time, and the last change; handover counts match the visible/read values or state the cap.

## Cross-slice notes

- 12 owns the band and brief visuals; this slice fixes the brief's input (watermark, deploy delta) and the journey acceptance. One band only.
- 27 owns the item model, filters and delivery; 13 owns capacity. This adds the row target and the leave step, not another queue.
- 25 owns the run page. Until `/deployments/[id]` ships, rows link `?deploymentId=` with the list filters; no second run detail.
- 05 renames `/dashboard/*` → `/*`. Every path above moves in that change; one 308 per
  retired path, no aliases.
- 39 owns the keymap and 06/40 the saved-view store; the morning chords and the trio are
  presets over those, not new registries.
