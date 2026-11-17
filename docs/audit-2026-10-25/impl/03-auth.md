# 03 — Auth pages (landmarks, errors, redirects, forms, titles)

## Done
- `<main id="main-content" tabIndex={-1}>` shell for every auth page — `apps/web/src/app/auth/layout.tsx` — new server layout; centering stays with each card page (`flex-1` supplies full height) because `/auth/me` is a tall page that must not be vertically centered.
- Visible `h1` on each auth card — `signin/page.tsx`, `signup/page.tsx` (both branches), `forgot-password/page.tsx`, `reset-password/page.tsx`, `verify/page.tsx` — `CardTitle` replaced with `<h1>` carrying the same classes; `/auth/error` and `/auth/me` already had one.
- Sign-in failures mapped by `error.code` — `_utils/dev-only.ts` — ordered rate limit (`TOO_MANY_REQUESTS` / status 429), `BANNED_USER`, `EMAIL_NOT_VERIFIED`, 2FA (`INVALID_CODE`/`INVALID_OTP`/`OTP_HAS_EXPIRED`/`INVALID_TWO_FACTOR_COOKIE`), `INVALID_EMAIL_OR_PASSWORD`; no regex on English copy. Dev conveniences (`devConveniencesEnabled`, `demoCredentialsEnabled`) unchanged.
- Sign-in state now carries `{ message, code, status }` — `signin/page.tsx` — both the password step and the 2FA challenge feed the same hint table; network rejections use the synthetic `NETWORK` code.
- Post-sign-in default is `/dashboard` and `redirectTo` is sanitized — `_utils/redirect.ts` (new), `signin/_utils/url.ts`, `signup/page.tsx` — `safeRedirectTarget()` resolves against a throwaway origin, so `//evil`, `https://evil`, `/\evil` and bare relatives fall back to `/dashboard`.
- Forgot/reset submit inside a real `<form onSubmit>` with `type="submit"` — `forgot-password/page.tsx`, `reset-password/page.tsx` — Enter now submits in the last field.
- Document title — `auth/layout.tsx` — `pageMetadata('Authentication', …)`; `/auth/me` and `/auth/error` keep their own nested titles.
- Checks: `bun lint --no-script` clean on all 10 touched files; `vitest run` on `_utils/dev-only.test.ts` + `signin/page.test.tsx` → 12 passed.

## Skipped
- Per-page titles ("Sign in", "Reset password", …) — would need five new route-local `layout.tsx` files and `layout = true` in their `route.info.ts`, which the wave rules forbid touching; the single auth layout still removes the "Deployer" tab.
- `/invite` and `/device` forms — outside `apps/web/src/app/auth/**`; they share finding 11-06/11-14 and can move to the same `<form>` pattern later.
- Route cut (`signup`, `me`) — deferred by the wave rules; both left in place. Auth API untouched.

## Risks
- Reviewer: confirm the `auth/layout` `<main>` does not double up on `/auth/me` (it owns a `container` and its own `h1`); height/scroll should be unchanged.
- Reviewer: `res.error.status` is not in Better Auth's inferred client type, so it is read through a local cast; a future client upgrade that types it can drop the cast.
- Reviewer: the 2FA branch also routes through the hint table, so a wrong TOTP now shows the 2FA hint rather than only the server message.
