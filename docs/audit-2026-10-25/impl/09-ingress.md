# 09 — Ingress & network overview

## Done
- Public lane “Turn off” now opens a confirmation naming the consequence (tunnel deleted, DNS records removed, lane off) and only then sends `public: null`; the “keep the edge for later” sentence is gone — `_components/public-edge-panel.tsx:108-119,215-268`.
- “Tear down” shares the same action-aware dialog; its copy no longer implies a non-destructive alternative — `_components/public-edge-panel.tsx:215-268`.
- Disabled controls touched by the above state a reason (`title` on Turn off/Save, `aria-describedby` text for the console Select) — `_components/public-edge-panel.tsx:112-116,483-494`, `_components/lane-cards.tsx:252-257,283-311`.
- Console-visibility `Select` has an associated `<Label htmlFor="console-visibility">` — `_components/lane-cards.tsx:269-272`.
- Exposure rows render explicit `public / local / none` text with `status-*` tokens and icon+text (no colour-only signal, no raw palette) — `_components/exposure-card.tsx:17-92`.
- Removed the overview `StatStrip` KPI strip; cards/tables and all links are unchanged — `network-view.tsx:82-94`; dropped the now-unused icon and `StatStrip` imports.

## Skipped
- Collapsing Turn off + Tear down into one control — kept both destructive paths but both now require confirmation; the single-control model needs the phase-2 `pause`/`resume` contract (`public: null` cannot be made reversible in the UI alone).
- `join-paths-card.tsx` raw `text-emerald-500` (N-15) — shared with `mesh/`, outside this task’s ownership.

## Risks
- Reviewer: confirm the shared `_components` files edited here (public-edge-panel, lane-cards, exposure-card) are not claimed by another wave-1 task; they are used only by `ingress/` and `network-view.tsx`.
- `public: null` and the teardown endpoint both delete provider resources; the dialog now says so, but the API still has no reversible “off”. Verify copy against a provider whose edge is not fully provisioned.
- Exposure semantics: `reachableOffMachine` is rendered `local`; `usesProviderAccount` is rendered `public`. Confirm that mapping matches the API’s exposure flags.
