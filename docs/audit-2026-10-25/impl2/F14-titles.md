# F14 — route titles (A2), wave 2b

Scope: `auth/{signin,forgot-password,reset-password,verify,error}`,
`{invite,device,manage/web-app}`, `dashboard/settings/**`.

## Created (metadata-only server layouts; pages are `'use client'`)

- `auth/signin/layout.tsx` — "Sign in" / "Use your account to manage the projects, services and nodes on this server"
- `auth/forgot-password/layout.tsx` — "Forgot password" / "Request a link that sets a new password on your account"
- `auth/reset-password/layout.tsx` — "Reset password" / "Choose a new password with the single-use link from your email"
- `auth/verify/layout.tsx` — "Verify email" / "Confirm that this address belongs to your account"

Each reuses `pageMetadata` from `@/lib/page-metadata` and returns `children`
unchanged; the parent `auth/layout.tsx` already supplies `<main>`.

## Added in place (pages are server components)

- `dashboard/settings/roles/page.tsx` — `pageMetadata('Roles', …)`
- `dashboard/settings/secrets/page.tsx` — `pageMetadata('Secrets', …)`

## Already correct, left alone

- `auth/error/page.tsx` ("Authentication error"), `invite/page.tsx`
  ("Accept invitation"), `device/page.tsx` ("Approve device"),
  `manage/web-app/page.tsx` ("Web appliance").
- `dashboard/settings/layout.tsx` ("Settings"), `account/` ("Account"),
  `node/` ("This node"), `users/` ("Users & access") from wave 2a.

## Entity titles

None. No in-scope route has a dynamic segment, so no `generateMetadata` was
needed. Dynamic-id sections (`dashboard/projects/[projectId]`, `nodes/[nodeId]`)
belong to other waves and still need the `generateMetadata` pattern.

## For the coordinator

- `dr:build` was not run (rule 5); new auth layouts are plain passthroughs and
  add no routes.
- No `app/layout.tsx`, `auth/layout.tsx`, page content or links touched.
