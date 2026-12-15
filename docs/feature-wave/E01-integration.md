# E01 — Identity security (integration)

Bundle E01 of the E-wave roadmap (`docs/feature-wave/E00-roadmap.md`):
password change with session revocation, passkey-first sign-in with a remembered
device, and one auth error table with a recovery path. Three workers ran on
disjoint paths; this doc is the delta the primary needs.

- **Migration slots: none claimed.** 0209–0211 are unused. Better Auth already
  owns `session`, `account`, `passkey`, `twoFactor` and `verification`; this
  bundle writes no new table and needs no backfill. `prefer the auth provider's
own store` was taken literally.
- **No new identity-tier module, controller or contract.** The auth store is
  Better Auth's, mounted by the shared HTTP edge at `/api/auth`; the dashboard
  already talks to it through `authClient`. A parallel self-service contract
  would have had to expose session tokens through the BFF, or re-implement
  `change-password` / `list-sessions` / `revoke-session`. It would also have
  needed BFF barrel + app-module edits that E01 must not make. The honest
  surface was the provider's own endpoints, so no `packages/contracts/**` and
  no `apps/api/**` file changed.
- **No new access middleware was needed** because no controller was added. The
  Better Auth endpoints used here (`change-password`, `list-sessions`,
  `revoke-session`, `revoke-other-sessions`) require a session; `change-password`
  additionally requires a fresh one (`freshAge` = 1 day).

## 1. What is real

### 1.1 Password change + real session/device revoke

| Fact                                                                                 | Source                                                                                                                                                                                                     | Where                                                   |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Session list (id, created, last used, expires, IP, user agent, impersonation marker) | `GET /api/auth/list-sessions` (`authClient.listSessions()`)                                                                                                                                                | `apps/dashboard/src/domains/identity-security/hooks.ts` |
| Current-session marker                                                               | the `session.id` from `authClient.useSession()` compared with each row id                                                                                                                                  | `sessions.ts` (`devicesOf`) + `devices-panel.tsx`       |
| Revoke one                                                                           | `POST /api/auth/revoke-session` with the row's token                                                                                                                                                       | `useRevokeDevice`                                       |
| Revoke all others                                                                    | `POST /api/auth/revoke-other-sessions`                                                                                                                                                                     | `useRevokeOtherDevices`                                 |
| Password change (current password verified, then new one hashed)                     | `POST /api/auth/change-password`, `revokeOtherSessions` default checked                                                                                                                                    | `useChangePassword` + `password-panel.tsx`              |
| Password policy                                                                      | `emailAndPassword.minPasswordLength: 8`, `maxPasswordLength: 128` (explicit in `packages/auth/src/server/auth.ts`), matching the invite/admin sign-up path and the dashboard `PASSWORD_MIN`/`PASSWORD_MAX` | `auth.ts`                                               |
| Provider refusal                                                                     | `AuthRefusal` (`failure` code + HTTP status + provider code); `assertAuthStatus({status:false})` throws `REVOKE_REFUSED`                                                                                   | `auth-errors.ts`                                        |

A refusal is shown as an `InlineAlert` above the device table (or inside the
password sheet) with the table's title/explanation/next step. **Neither panel
uses a toast**; a failed revoke can never produce a success toast.

The two panels are mounted unconditionally on
`apps/dashboard/src/app/(app)/settings/authentication/page.tsx`, before the
admin-gated `providers.isError / isPending / grid` branch. That matters: the SSO
block needs `settings:read`, self-service password/session management does not.

### 1.2 Passkey-first sign-in with a remembered device

- The sign-in screen reads `window.PublicKeyCredential` **after mount**:
    - `available` → the primary CTA is the passkey button, with the password form
      below an explicit “Or sign in with a password” separator (the password
      submit becomes secondary). No dead button before hydration.
    - `unsupported` → no passkey button; an inline alert says the browser has no
      WebAuthn support and gives the password path.
    - `unknown` → password form only.
- Passkey sign-in goes through the configured `usePasskey` plugin
  (`authClient.signIn.passkey()`); enrolment stays on the existing Account →
  Passkeys panel (`authClient.passkey.addPasskey` / `deletePasskey`), which the
  plugin also backs.
- Remembered device:
    - Password sign-in passes `rememberMe` from a default-checked “Remember this
      browser for 30 days without use” checkbox.
    - The 2FA step keeps “Trust this device for 30 days”.
    - Both lifetimes are now **named in config**, not inherited defaults:
      `SESSION_LIFETIME_DAYS = 30` drives `session.expiresIn`, and
      `TRUST_DEVICE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60` drives
      `useTwoFactor({ trustDeviceMaxAge })`.
    - Copy: “until you sign out, or for 30 days without use” (the session is
      rolling; the absolute ceiling is 30 days without use).
- **RP ID / origin: verified, not changed.** `passkeyCoordinates` derives
  `rpID` from `AUTH_BASE_DOMAIN` (leading dot stripped) and `origin` from
  `APP_URL ?? NEXT_PUBLIC_APP_URL`; `PASSKEY_RPID`/`PASSKEY_ORIGIN` still
  override at the factory. `auth.ts` passes exactly those inputs. The derivation
  and the overrides are covered by `packages/auth/src/server/plugins/passkey-coordinates.spec.ts`
  and two cases in `auth.spec.ts`. The env catalogue deliberately removed the
  two override variables (derived configuration), so `createBetterAuth` does
  not read them; a deployment whose console origin does not follow
  `AUTH_BASE_DOMAIN` must pin them through the factory options.

### 1.3 One auth error table with a recovery path

`apps/dashboard/src/domains/identity-security/auth-errors.ts` is the single
mapping. Every entry carries a title key, an explanation key and a next-step
key; the UI never renders `error.message` or any other provider string.

Codes: `rate-limited`, `banned`, `unverified`, `two-factor-required`,
`invalid-credentials`, `session-expired`, `provider-unavailable`,
`passkey-rejected`, `passkey-unsupported`, `invalid-code`,
`invalid-backup-code`, `origin-refused`, `sso-cancelled`, `password-policy`,
`unknown`.

- Password sign-in, passkey sign-in, SSO start, TOTP/backup-code verification
  and the initial `?error=` redirect all resolve through it.
- `twoFactorRedirect` is not an error, but the 2FA step renders the
  `two-factor-required` entry so “what now” comes from the same table.
- Rate-limit copy states the real window: `AUTH_RATE_LIMIT_WINDOW_SECONDS = 60`,
  mirroring the `/sign-in/email` rule in `packages/auth/src/server/auth.ts`.
  Better Auth's 429 body carries no code and the `X-Retry-After` header is not
  exposed by CORS, so the shared constant is the only honest source.
- `apps/dashboard/src/i18n/messages/en.ts` / `de.ts`: +86 keys (en/de parity,
  placeholder parity); 12 obsolete single-sentence sign-in error keys removed.
  No new literal-allowlist entries.

## 2. Files

New:

- `apps/dashboard/src/domains/identity-security/auth-errors.ts`
- `apps/dashboard/src/domains/identity-security/auth-errors.spec.ts`
- `apps/dashboard/src/domains/identity-security/sessions.ts`
- `apps/dashboard/src/domains/identity-security/sessions.spec.ts`
- `apps/dashboard/src/domains/identity-security/passkey.ts`
- `apps/dashboard/src/domains/identity-security/hooks.ts`
- `apps/dashboard/src/app/(app)/settings/authentication/_components/password-panel.tsx`
- `apps/dashboard/src/app/(app)/settings/authentication/_components/devices-panel.tsx`

Modified:

- `apps/dashboard/src/app/signin/page.tsx`
- `apps/dashboard/src/app/signin/_components/signin-form.tsx`
- `apps/dashboard/src/app/(app)/settings/authentication/page.tsx`
- `apps/dashboard/src/i18n/messages/en.ts`
- `apps/dashboard/src/i18n/messages/de.ts`
- `packages/auth/src/server/auth.ts`
- `packages/auth/src/server/auth.spec.ts`
- `packages/auth/src/server/plugins/securityPlugins.ts`

No shared barrel, `table-ownership.ts`, app module, root package, CI, dashboard
shell/nav/route file was edited.

## 3. Integration snippets (primary-owned files, NOT applied)

There are now two self-service password/session surfaces: the new panels on
Settings → Authentication and the older `SecurityPanel` / `SessionsPanel` on
Settings → Account. **Pick one.** The recommended end state is Account (any
signed-in operator looks there first); the Authentication mount was the surface
this bundle owned. Do not keep both.

Option A — move the new panels to Account and remove the legacy pair:

```tsx
// apps/dashboard/src/app/(app)/settings/account/page.tsx
import { DevicesPanel } from '../authentication/_components/devices-panel'
import { PasswordPanel } from '../authentication/_components/password-panel'

// replace <SecurityPanel … /> and <SessionsPanel … /> with:
<PasswordPanel />
<DevicesPanel />
```

```tsx
// apps/dashboard/src/app/(app)/settings/authentication/page.tsx
// remove these two lines and their imports:
<PasswordPanel />
<DevicesPanel />
```

Option B — keep the new panels on Authentication and delete the legacy pair
from Account (`_components/panels/security-panel.tsx` keeps 2FA/step-up; only
remove its password trigger, and remove `panels/sessions-panel.tsx` plus its
import from `account/page.tsx`).

The legacy Account `PasswordSheet`/`SessionsPanel` still surface
`error.message` (raw provider text) and toast a success. Leaving them mounted
next to these panels keeps a non-typed path alive, so one of the two options is
part of finishing this bundle.

## 4. Commands actually run

From `apps/dashboard`:

- `bun --bun vitest run src/domains/identity-security src/app/signin`
  → `Test Files 3 passed (3)`, `Tests 74 passed (74)`.
- `bun --bun vitest run src/i18n/messages/coverage.spec.ts`
  → 2 failures, both caused by other in-flight bundles:
  `renders no unlisted literal copy` (112 findings, all in
  `releases/**`, `services/**`, `domains/board/**`, `domains/fleet/**`,
  `domains/integrations/**`, `domains/releases/**`) and the matching stale
  allowlist entries. `catalog coverage`/parity/placeholder and
  `uses every catalog key` pass; grep of the failure log for E01 paths returns
  zero findings.
- `bun check --no-script` → exit 1, 4 errors in 3 files, all outside E01 and
  moving as parallel bundles land: `services/[serviceId]/runtime/_components/runtime-view.tsx`
  (×2), `settings/notifications/page.tsx` (×1),
  `domains/access/models/template-model.spec.ts` (×1). **Zero errors in E01
  files.**
- `bun fmt --check <all E01 files>` → all matched files use Prettier style.

From `packages/auth`:

- `bun check --no-script` → `✓ No type errors in 134 files`.
- `bun --bun vitest run src/server/auth.spec.ts src/server/plugins/passkey-coordinates.spec.ts`
  → `Test Files 2 passed (2)`, `Tests 43 passed (43)`.
- `bun fmt --check src/server/auth.ts src/server/auth.spec.ts src/server/plugins/securityPlugins.ts`
  → all matched files use Prettier style.

Root guards (all exit 0, run after the bundle landed):

- `bun check:access-requirements` → “OK: every served procedure declares exactly one access middleware”.
- `bun check:abort-signal` → “C6 ratchet OK — 181 known site(s)”.
- `bun check:dashboard-polling` → “PASS: no new dashboard polling”.
- `bun check:design-tokens` → “PASS: no new design-token findings”.
- `bun check:a11y-audit` → “PASS: no new accessibility-audit findings”.
- `bun check:package-subpath-imports` → “ok — every subpath is exported by its package”.

## 5. Degraded paths, named

- `InlineAlert` has no `success` tone; the password success message uses
  `tone="info"`. Add `'success'` to `AlertTone`/`ALERT` in `packages/ui` to
  change one word.
- Better Auth's 429 response is outside this bundle's control: no code, no
  CORS-exposed retry header. The table therefore names the configured 60-second
  window rather than a per-response number.
- The remembered-device lifetime for the 2FA bypass is a browser cookie; clearing
  cookies removes the trust before 30 days.
- Passkey ceremonies need a secure context. `*.localhost` is treated as secure
  by Chromium-family browsers; a browser or deployment that does not is reported
  as `passkey-unsupported` rather than offering a button that cannot work.
- The old `test/components/signin.spec.tsx` (outside the current vitest include)
  still asserts the pre-E01 copy and renders `<SignInForm next={…} />` without
  `initialFailure`; the prop is optional so type-check stays green. Update it if
  that harness is revived.
- The Account page's legacy password/session panels are untouched (outside this
  bundle's owned paths) and still bypass the typed table; see §3.
