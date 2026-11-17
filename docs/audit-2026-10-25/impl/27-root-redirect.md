# 27 — Root session router

## Done

- `/` replaced the marketing landing with a server redirect — `apps/web/src/app/(app)/page.tsx` — body is now `getSessionFromCookie()` then `redirect(AuthSignin())` for no session, `AuthDashboard()` (i.e. `/dashboard`) when a session exists; no client hooks, no UI, no `PageTimingLogger`.
- Kept `Home.Route(Page)` so the declarative route contract and `not-found.tsx`'s `Home` reference still resolve; no `route.info.ts`/`routes/index.ts`/`dr:build` change (per IMPL-RULES 2).
- Metadata kept to the previous absolute title (avoids the `Deployer · Deployer` root-template duplication) and a one-line description.
- Lint: `bun lint --no-script 'src/app/(app)/page.tsx'` → `✓ No problems in 1 file`.

## Skipped

- Deleting `(app)/layout.tsx`, `MainNavigation`, `SessionHydrationProvider`, the `Home` route, and moving the file to `app/page.tsx` — proposal 49 Phase 1 items; layout is task 02's file and the rest are route deletions the wave forbids.
- Session-aware hero / `signInHref(returnTo)` (11-04) — no landing hero remains, so the link-level fix is moot on `/`; the helper belongs to the sign-in/manage slices.

## Risks

- Reviewer should verify middleware does not already redirect `/` (no middleware change was made) and that `/` reaches `/dashboard` exactly one hop when signed in.
- `/manage/web-app` and other hand-written sign-in links still lose their return path (11-04 remainder), by design out of scope here.
- The `(app)` layout (nav + `MainNavigation`) still wraps this redirect until task 02 removes it; redirects happen before content flush, but a layout-level stream should be checked during the central build.
