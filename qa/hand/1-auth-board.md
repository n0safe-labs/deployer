# Hand verification — Auth & Board

Run: 2026-11-28, one Chrome tab (`hv-auth` group) against http://web.deployer.localhost.
Shared browser: other agents were signed in to the same profile, so identity changes were not
stable. App was served by an overloaded Next dev server (HMR websocket failures, session checks
returning 500, pages stalling before hydration); this is noted per case where it mattered.

| id | verdict | evidence (what I did + what the screen said) |
|---|---|---|
| AUTH-01 | PARTIAL | Invited account `hv-auth-invite@example.com` was created and its chosen password is accepted by the real auth endpoint from the browser (`POST /api/api/auth/sign-in/email` → `200`, `{"redirect":false,"token":"…","user":{…"email":"hv-auth-invite@example.com"}}`). The sign-in **page** never became interactive in this run (stuck at 30 JS chunks, HMR websocket failing), so a form submit degraded to a native GET and the browser session stayed `admin@admin.com`; no session was created through the form. |
| AUTH-02 | WORKS | On `/signin`, wrong password for `admin@admin.com` and for `hv-no-such-user@example.com` both produced the identical alert "Couldn't sign in — That email and password don't match an account here." No hint that the account exists. |
| AUTH-03 | BLOCKED | Clicked "Sign out": the next `GET /api/api/auth/get-session` returned `null`, and a hard reload of `/` redirected to `/signin?next=%2F`. Local invalidation is real, but "everywhere" is a second-device effect that cannot be tested with one signed-in browser; the shared profile was re-authenticated as admin by another agent minutes later. |
| AUTH-04 | WORKS | Repeated hard reloads of `/board` (`/`) always came back signed in as `admin@admin.com` with the board data, no sign-in detour (except after the deliberate sign-out, AUTH-03). |
| AUTH-05 | WORKS | Created invitation for `hv-auth-invite@example.com`; the one-time link `…/invite/JYPs7…` was shown once. While signed in as the issuing admin the accept attempt was correctly refused ("an invitation cannot be accepted by the account that issued it"). After sign-out, the link opened "Create your account", the email was fixed, I set name/password and submitted; Invitations then showed the row as **Accepted**, and `/api/access/users` listed `HV Auth Invite <hv-auth-invite@example.com>` (`emailVerified:true`). |
| AUTH-06 | BLOCKED | `/settings/account` → "Add passkey" opened the sheet, then "Couldn't save — The operation is not allowed at this time because the page does not have focus." The shared Chrome window is not focused and the Linux host has no platform authenticator; WebAuthn cannot complete. |
| AUTH-07 | BLOCKED | "Turn on two-factor" opens "Enter your password to start" and the admin password is not available; the invited user's session could not be held in the shared browser (every read resolved to admin). No authenticator app or backup codes can be enrolled, so the challenge/backup-code path is unreachable. |
| AUTH-08 | WORKS | From the page: `fetch('/api/api/auth/get-session')` → `200` with `email: admin@admin.com`, `hasSession: true`, expiry 2026-12-27; after sign-out the same call returned `null`. (One transient `500` during the dev-server overload.) |
| BOARD-01 | WORKS | `/` showed "0 rolling out · 1 needs you", "Updated 0 seconds ago" which reset while polling, and real data: 2–3 releases from `hv-release-api` (Failed/Cancelled), a 14-day chart ("Last 14 days: 2 releases, 0 live, 2 failed"), and a live needs-you row. Later a "1 rolling out / run 42f526c8 Development Rolling out" appeared, i.e. it tracks new activity. |
| BOARD-02 | WORKS | Clicked the "Just left" row "run a7db58fe development Failed": it navigated to `/releases?run=…`, then `/releases/a7db58fe-…` opened the full release view (Pipeline stages, Details, Timeline, Health "no health address", Logs, Rollbacks). Not a dead list link. |
| BOARD-03 | WORKS | Clicked "Open inbox" on the Needs you panel → `/inbox`, which listed the same row "hv-release-api — last deployment failed · Blocking · development · no error message reported", 1–1 of 1. (Clicking the row itself goes to `/releases`, which also opened the failed release.) |
| BOARD-04 | WORKS | Resource gauges moved between polls: node CPU 11%→19%→16%, memory 16%→21%→20%, fleet CPU 18%→24%; disk stayed "Disk (sample) 59%". The panel itself says "Bars are live readings, except disk" — the live part is genuinely live, and the sample part is labelled. |
| BOARD-05 | BROKEN | No node filter exists on the Board. The interactive snapshot of `main` has only New release / All releases / Insights / Open inbox / All nodes / one node link. "All nodes" goes to `/fleet`; clicking a node goes to `/fleet/nodes/<id>`. Nothing narrows the board by node. |
| BOARD-06 | WORKS | Before any release existed the board rendered the first-run empty state: "Get started 2 of 3 done", "Ship a service — To do", "Release activity — No release in the last 14 days", "Needs you — Nothing is waiting on you", and it hid Rolling out/Just left rather than showing empty tables. That is a real, deliberate empty state, not a spinner. |

## What is actually good here

The board is the strongest part. It is not optimistic UI: the release rows, the headline counts,
the 14-day chart and the needs-you row all came from releases another agent actually created, and
the page repolled on its own ("Updated" reset, CPU/memory moved). "Just left" really opens the
release detail, and "Open inbox" lands on the same blocking item in the inbox. The empty state is
designed rather than accidental. On auth, the generic wrong-password message is genuinely
non-enumerating, the invite issuer guard is a real server-side rule, and the invited account is
created and its password authenticates. What is not trustworthy yet: the sign-in page's
pre-hydration fallback claims to work but submits a native GET that put `password=…` in the URL,
and the Board has no node filter at all. Passkeys and 2FA remain unverified because this
environment has no focused browser/authenticator or known account password.
