# F10 — setup host: claim, preflight, resume draft, completion report

## Changed

**apps/setup (the setup host)**

- `src/views/lib/claim.ts` (new): `?claim=` → `sessionStorage`
  (`deployer.setup.claim`), removed from the address bar on adoption, and
  `SetupClaimLinkPlugin` — attaches `x-setup-claim` to EVERY call from this app.
  A link plugin, not per-call context: the gated set (`trigger`, DB probe,
  `joinMesh`, `issueMeshToken`, `getPreflight`) is exactly what a caller forgets.
  The prefix proxy forwards the header verbatim, so nothing else was needed.
- `src/views/lib/draft.ts` (new) + `draft.spec.ts`: non-secret draft
  (`deployer.setup.draft`) projected from the trigger payload. Dropped: admin
  password, join/mesh tokens, DB credentials; DB URL reduced to host + database.
- `src/views/components/preflight-list.tsx` (new): typed rows, `✓ / ✕ / –`,
  the fix beside a failure, "Verify:" beside a skipped check, `skipped` labelled
  "not checked" — never rendered as a pass.
- `src/views/components/setup-welcome.tsx` (new): adopts the claim once, renders
  the preflight, mounts the wizard ONLY on `report.ready`, states "Could not
  check this host" (never a pass) on a failed read, and offers a re-check.
  Shows the retained draft + "Discard draft".
- `pages/setup.tsx` renders `SetupWelcome`; its column scrolls so preflight +
  wizard fit.
- `setup-adapters/endpoints.ts`: `getPreflight`.
- `setup-adapters/hooks.ts`: `useSetupPreflight`; the draft is written BEFORE the
  trigger request, so a 403 (claim) or 409 (configured) keeps the answers.

**apps/web**

- `app/setup/page.tsx`: a completed install no longer blind-redirects to sign-in.
  It renders the report; failed reads are stated ("Could not read the node
  config: …"), never rendered as a missing feature.
- `app/setup/_component/SetupComplete.tsx` (new): the completion surface —
  endpoint, admin (from the tab's draft), cluster role, dashboard, plus the
  verification rows (server routing per target + this browser's probe). The way
  out appears only when verified; on failure it is "… unverified" + re-check.
  No success claim before verification.
- `domains/setup/claim.ts`: strips `?claim=` after adoption.
- `domains/setup/draft.ts` (new): same shape/key as the setup host's.
- `domains/setup/{endpoints,hooks}.ts`: `getPostSetupDestination`; draft written
  from the trigger.
- `app/setup/route.info.ts`: repaired — a previous `dr:build` had spliced the
  auto-generated flags block into the middle of the object (the file did not
  parse). `claim` kept.
- `app/setup/page.test.tsx`: the redirect assertion became a report assertion,
  plus a "failed read is stated" case.

## Not done / limits

- The shared wizard (`packages/ui/.../setup`, outside these paths) still has no
  draft RESTORE and no `complete` step, and still calls `markSetupComplete()` on
  the `completed` event (setup-wizard.tsx:194-201). The draft is therefore saved
  and shown, not pre-filled into the forms.
- `SetupDraft` is duplicated per host (separate origins = separate
  `sessionStorage`). Move it into `packages/ui/components/setup/setup-storage.ts`
  when the web `/setup` wizard mount is deleted.
- "Copy invite link" (F7) is not on the completion surface: no invite procedure
  exists yet.
- No builds/tests/dr:build were run.

## Coordinator

- `bun check` and `build:types`; `dr:build` for `apps/web` (route.info.ts).
- The web `/setup` mount still renders the duplicate wizard (S-10) — deleting it
  makes `SetupComplete` + `SetupWelcome` the only consumers left.
