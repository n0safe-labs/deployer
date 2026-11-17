# 03 — Motion & interaction

## 1. Modern direction — motion that explains change, then stops

The instrument panel is calm because it is **finished**. Motion answers one question —
*what just changed, and where did it come from* — then leaves the screen still. Today the
opposite holds: 71 `animate-spin` sites (25 guarded for reduced motion), perpetual
`animate-ping` on every busy row, a route bar that fakes progress, global smooth scroll.
The screen is never still, so nothing reads as a change.

Four rules, in priority order:

1. **Causality only.** Animate an object between two states that a user caused, or the
   arrival of data that replaced a placeholder. Nothing animates because a page loaded.
2. **Never loop, except one thing.** A loop means "still working" forever, which is not
   information. The only exception is a progress bar driven by a real fraction.
3. **Distance decides duration, not taste.** 0 ms for anything the hand is already doing;
   ≤120 ms for colour and ring; ≤220 ms for a surface that moves; ≤280 ms for a page change.
4. **Reduced motion is a different design, not a slower one.** Movement becomes a colour or
   position change at 0 ms. Nothing moves, nothing fades, nothing shrinks; state is still
   fully communicated.

### Scale (the only motion vocabulary)

| Token | Value | Use |
|---|---|---|
| `--dur-0` | `0ms` | press, focus ring, optimistic writes, selection |
| `--dur-1` | `120ms` | hover colour, border, tab underline, flash in |
| `--dur-2` | `180ms` | chevron, row expand, popover, value flash decay |
| `--dur-3` | `220ms` | dialog/sheet, banner enter, palette |
| `--dur-4` | `280ms` | page/shared-element transition |
| `--ease-out` | `cubic-bezier(.2,.8,.2,1)` | everything entering or settling |
| `--ease-in` | `cubic-bezier(.4,0,1,1)` | everything leaving |
| `--ease-linear` | `linear` | real-fraction progress only |

Motion is selected by `data-motion` on `<html>`: `full` (default) or `reduced` (OS
`prefers-reduced-motion` **or** the user preference from 26 §New capabilities #5/#8). The
CSS keys off the attribute, never per-component `motion-reduce:` classes — the 25 partial
guards prove that opt-out does not hold.

### The interaction ladder

| Input | Response | Duration |
|---|---|---|
| hover | background/border/text colour only; never transform, scale, shadow bloom | `--dur-1` |
| press | existing `active:translate-y-px` (`button.tsx:9`); nothing else | `--dur-0` |
| focus-visible | ring appears instantly, opaque; never transitions in | `--dur-0` |
| selection (row, tab, palette cursor) | instant, no lerp, no `transition-colors` on the moving highlight | `--dur-0` |
| mutation | optimistic state applied at 0 ms; server result corrects in place | `--dur-0` then flash |

## 2. Surface map — where motion lives, and what it becomes when reduced

Motion is not page-scoped, so this part replaces the page inventory: every surface that
moves, in the order the operator meets it.

| Surface | Full motion | Reduced |
|---|---|---|
| Shell rail collapse | width `200ms` linear (`sidebar.tsx:241,253`) | instant width, keep the flag |
| Navigation (any route) | **no transition** except the shared element below | plain navigation |
| Table row → detail | the row's name is the `view-transition-name`; the header morphs from the row (3 pairs: deployment→run, node→node, service→service) | plain navigation |
| Stream live / lost | banner enters `--dur-3`, then static; live vs lost is a solid vs hollow dot (colour, not spin) | banner appears; same dot |
| Status / live value | one `--dur-1` colour crossfade on dot + label; one tinted flash on a number that moved (`--dur-2` decay, up/down) | colour and the arrow only; no flash, no ring |
| Docker pull | real per-layer fraction on `Progress`, `linear` — never a synthesized bar | same bar, no smoothing |
| Command palette | open `opacity + scale .98→1` `--dur-2`, close `--dur-1`; a command that must work keeps the palette open with its own result line | instant |
| Dialog / sheet | Radix fade+slide `--dur-3`, exit `--dur-2` `--ease-in` | no slide, 0 ms |
| Charts | range change swaps the dataset with one `--dur-1` crossfade of the whole plot; series never draw-on | instant swap |

Content choreography: the shell and header are painted real from `PageFrame` and the body
is replaced once (12/S-02, S-03); new content enters `opacity 0→1` + `2px y` at `--dur-2`
**only if the read took >180 ms**. A fast read renders with no animation frame at all.

## 3. Destructive actions — delete the fake motion

| Delete | Where | Why |
|---|---|---|
| `nextjs-toploader` + `<NextTopLoader />` | `app/layout.tsx:8,134`, dep in `package.json:48` | Fakes route progress to 80% and stalls. It is the single most-read lie in the app. |
| `animate-ping` / `animate-spin` from status | `components/dashboard/status.tsx:207,220,258-271` (`animate` on every busy status) | A busy deployment *is* "working"; 40 rows of perpetual ping say nothing and never stop. Busy keeps its colour and its label. |
| `StatusDot pulse` prop + call sites | `status.tsx:190-220`, `HeaderLiveStatus.tsx:63,74-83` | Pulse on the header pill means "connection is live" by vibrating, which is the least legible way to say it. |
| `animate-pulse` everywhere | `shadcn/skeleton.tsx:5`, `docker/layout.tsx:55`, `deployment-timeline.tsx:11`, `docker-scan-stack-panel.tsx:140` | A skeleton already says "not here yet"; pulsing adds a second, fake clock. Static hairline block only. |
| 71 `animate-spin`, replaced by one primitive | dead `atomics/atoms/Icon.tsx:19` + `Loader.tsx:14`, `shadcn/spinner.tsx:25`, `data-export.tsx:637,656`, ~60 call sites in views | Spinners as the default busy vocabulary, in buttons, table cells, toolbars and modals. None of them says what is busy. |
| The reduced-motion spinner exception | `globals.css:441-460` (`.animate-spin { animation-duration: 2s }`) | Slowing a spinner is still a spinner; the allow-list is how 46 unguarded sites survived. |
| Global `scroll-behavior: smooth` | `globals.css:86-89`, `app/layout.tsx:76-79` | Hijacks every scroll on the page, including flings and log jumps. Opt in per call, `instant` when reduced. |
| `transition-all` on primitives | `shadcn/progress.tsx:29`, `button.tsx:9` | `all` animates layout properties; on `Progress` it animates the bar *backwards* on every re-render. |

Nothing here is a feature: each promises an action it does not take.

## 4. New capabilities & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Motion tokens + `data-motion` | one vocabulary; reduced motion becomes a design, not a patch | `globals.css`, root `layout.tsx` | none | S | 26 §#5 |
| 2 | Shared-element route transition | row → detail keeps the object you clicked; "which deployment am I in" is answered by continuity | 3 pairs only | none — React 19.2 `<ViewTransition>` on Next 16.4.6 | M | 42, 33 |
| 3 | `BusyLabel` primitive | replaces 71 spinners: keeps the label, adds the gerund + `aria-busy`, zero layout shift, no motion in reduced mode | all buttons/rows | none | S | 23 |
| 4 | Value-change flash | a number that moved is noticed without a spinner or a toast | stat chips, freshness, health meters | none (compare previous render) | S | 43 |
| 5 | Command feedback in place | ⌘K reports *Running → Done / Failed* on the command's own line; failure stays retryable instead of closing into a toast | `command-palette.tsx` | action contract exposes per-command pending/error | S | 23, 25 |
| 6 | Optimistic mutation contract | stop/start/scale/archive change the row instantly, then reconcile or revert with a neutral flash | services, deployments, containers | `onMutate` + rollback; none exists today (0 matches) | M | 23, 22 |
| 7 | Presence cursors (gated) | two operators editing one environment see each other's cursor and field claim | environment editor, change stream | presence endpoint + SSE channel; no such endpoint exists | M | 22, 39 |
| 8 | Motion audit guard | a test that fails on a new looping animation, so this slice cannot rot | `globals.css` + lint/test | none | S | 1 |

#7 is gated: it needs new server state, and no multi-operator session exists today.

## 5. Implementation plan

**P0 — tokens (S).** Four durations, three easings, the `data-motion` contract in
`globals.css`, set from OS media + the 26 preference; delete the `.animate-spin`
reduced-motion exception and global `scroll-behavior`.
Accept: `data-motion="reduced"` yields `0.01ms` app-wide with no per-component class.

**P1 — deletion sweep (S).** Remove `nextjs-toploader`, the `pulse` prop, `animate-ping` /
`animate-spin` in `status.tsx`, every `animate-pulse`; name properties in `button.tsx` and
`progress.tsx` instead of `transition-all`.
Accept: zero `animate-pulse`/`animate-ping`; `animate-spin` only inside `BusyLabel`.

**P2 — busy contract (S).** `BusyLabel`: `<span aria-busy>Label…</span>`, no spinner, no
width change; migrate the 60 call sites one area at a time.
Accept: no button changes width when it starts working; reduced mode is layout-identical.

**P3 — loading → content (M).** Content enters once after a 180 ms delay; the header is
never a skeleton (12/S-02, S-03). Value flash on metric cells.
Accept: 60 ms response shows no animation; 1 s shows one fade and no second skeleton.

**P4 — route continuity (M).** Three shared-element pairs behind a flag; abort to plain
navigation under reduced motion or an unsupported browser.
Accept: back/forward restores position; the transition never delays the route change.

**P5 — command + optimistic (M).** Palette result line, then the optimistic contract on the
four idempotent mutations.
Accept: a failing command keeps the palette open with the error on its line; a failed
optimistic mutation reverts with the neutral flash and no toast.

## 6. Acceptance criteria

1. `grep` finds no `animate-pulse`, no `animate-ping`, no `nextjs-toploader`, and no
   `animate-spin` outside `BusyLabel`.
2. With `prefers-reduced-motion: reduce`, computed `transition-duration` is ≤`0.01ms` for
   every element and computed `animation-name` is `none` app-wide — the only allow-list is
   empty.
3. No element loops: a rendered-markup test asserts every `animation-iteration-count` is a
   finite number.
4. A response faster than 180 ms produces zero animation frames between placeholder and
   content; a slower one produces exactly one.
5. One value change produces exactly one flash; two rapid changes do not queue.
6. `⌘K` on a slow command shows its own pending state and does not close; on failure the
   palette keeps focus and the error is reachable by keyboard.
7. No focus, error, alert or destructive-confirm surface animates: `0ms`, no transform.

## Cross-slice notes

- **01 (identity) / 08 (states)** own the colour and type of every state this slice moves,
  and the loading/empty/error vocabulary; this slice decides only how the transition between
  two of those states behaves. One owner per question.
- **09/26** own the announcement channel: `BusyLabel` sets `aria-busy` and does not
  announce; the announcer says the result once.
- **28 (PPR)** requires a real frame before content animation is meaningful — P3 is blocked
  on 12/S-02.

## Open questions

- Should `--dur-*` scale per user (0.5×) or stay binary reduced? Binary is testable;
  scaling invites a second off-spec vocabulary.
