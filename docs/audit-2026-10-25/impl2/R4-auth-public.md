# R4 — auth, public, root router

## Deleted
- `src/app/auth/signup/**` (page, schema, route.info)
- `src/app/auth/me/**` (page, layout, `_components`, `_hooks`, `_models`, `_utils`, route.info)
- `src/app/(app)/**` (layout, `MainNavigation` shell page, route.info)
- `src/app/(internal)/~offline/**`
- `src/app/sw.ts`, `src/app/__tests__/service-worker.test.ts`
- `devConveniencesEnabled` from `auth/_utils/dev-only.ts` + its test (only the sign-up link used it)

## Created
- `src/app/page.tsx` — server component, `getSessionFromCookie()`, redirects to
  `/dashboard` or `/auth/signin`. Uses `AuthDashboard`/`AuthSignin` from `@/routes`.
- `src/app/route.info.ts` — `page = true`, name `Home` (see coordinator item 1).

## Links updated
- Sign-in card: sign-up link removed; always renders "Accounts are created by an
  administrator…". Dropped the unused `AuthSignup` import and its test mock.
- `auth/layout.tsx`, `auth/signin/schema.ts`: stale `/auth/me` and `signup/schema`
  comments removed.
- No surviving in-area link pointed at `/auth/me`; the only one lived in the
  deleted `auth/me/_components/accounts-section.tsx` (its `AuthMe()` redirect is
  now `/dashboard/settings/account`'s job).

## Middleware
- `WithAuth.ts` matcher: removed `/profile` and `/auth/me`; auth middleware kept.
- Test: removed `/profile`, `/auth/me` from protected paths and `/auth/signup`
  from public paths.

## Coordinator must fix
1. Run `dr:build`: `routes/index.ts` still imports the deleted `(app)`, `auth/me`,
   `auth/signup`, `~offline` route.info files; the new `app/page.tsx` needs the
   regenerated `Home` export (name kept in `app/route.info.ts` so
   `not-found.tsx`'s `Home.Link` survives).
2. 308s for `/auth/signup` → `/auth/signin`, `/auth/me` →
   `/dashboard/settings/account`, `/~offline` → `/`.
3. `components/navigation/MainNavigation.tsx` and
   `utils/providers/SessionHydrationProvider.tsx` are now unreferenced (imported
   only by the deleted `(app)` layout) — delete in the shell wave.
4. Stale private-path entries: `next-sitemap.config.js` `/~offline`,
   `src/__tests__/sitemap-config.test.ts` `/profile`.
5. `serwist` / `@serwist/turbopack` are now unused in `apps/web`.
