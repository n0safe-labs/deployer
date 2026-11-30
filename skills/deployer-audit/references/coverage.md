# Coverage — what to test on each area

Open each area from the navigation and audit what is actually there. The screen names below are the product areas; the exact routes and labels may change, so take the real ones from the running app.

For each screen apply the loop in `SKILL.md` §3 (list / detail / form / status / stream). Below is what is specific to each area.

## Sign-in and onboarding

- Wrong password, empty fields, expired invite, invite for a different email.
- First-run setup: can you get from zero to a working console, and is every step resumable after a reload?
- Session expiry mid-action: clean redirect back, no lost form, no loop.
- Sign-out everywhere actually invalidates the other session.

Broken when: errors are generic, the form hangs, a reload loses the wizard, or a forbidden link flashes before the redirect.

## Home / overview

- The platform verdict is one statement, and its evidence matches the areas below it.
- Partial failure is named. If one source could not be read, the verdict must not claim it was checked.
- Counts (nodes, deployments, admissions) agree with the corresponding lists.
- Empty install shows the next step, not a wall of zeros.

Broken when: "healthy" while a component is down, the same fact is stated four times with different numbers, or a query error silently drops a panel.

## Projects

Screens: list, templates, overview, environments (and compare/groups), services, domains, TLS, databases, dependencies, jobs, monitoring, previews, members, activity, settings.

- Overview totals match the child pages; activity has the actions you just performed.
- Environment compare shows real differences; identical environments say so instead of rendering an empty table.
- Domains and certificates show pending states explicitly and retry.
- Database connection info is masked, copyable, and deletion names the database.
- Job queue shows queued/running/failed with a reason and a retry.
- Members: role changes and removal are gated, self-removal is blocked.
- Danger zone names the project and requires confirmation.

Test with **two** projects and **two** accounts: none of another tenant's identifiers may appear, even by URL.

## Services and releases

- Status vocabulary is the real one — awaiting approval, queued, building, deploying, success, failed, cancelled — not a generic binary.
- Build logs stream, cancel works, and the half-built state does not stay behind.
- Runtime tab agrees with reality: replicas, image tag, restart count, health.
- Logs: follow, search, reconnect, timestamps; no duplication or loss on remount.
- Metrics: units and ranges labelled; "no data" is not drawn as zero.
- Health: probe path, interval, last result, and what a failing probe looks like.
- History: revisions list, rollback target, confirmation.
- Variables: secrets masked, reveal is deliberate, saving marks the service dirty for redeploy.

## Fleet

- Nodes: heartbeat and age, manager/worker role, drain/resume gated, stale shown as stale.
- Services: desired vs running, task history, and a readable reason when placement fails.
- Containers: state, image, ports, logs.
- Images: sizes, dangling, scan entry point.
- Volumes and networks: usage and attachments agree with the host.
- Admissions: approve/deny, expired requests, and the effect on membership.
- Activity/events: real stream, deduplicated, reconnects.

Broken when: a silent node is shown as live, a failed task shows as running, or the page freezes on the first error.

## Access

- Users: role, last seen, disable/remove gated.
- Roles: the permission matrix matches what the API actually enforces — try an action the matrix says is allowed and one it says is denied.
- Keys: the secret is shown once, and revoking takes effect immediately.
- Invitations: pending, expired, accepted; the invite link works cold.
- Audit: entries appear for the actions you just took, with actor and target.
- Review: nothing stuck; reviewer actions gated.

## Network

- DNS records agree with the domains shown on projects.
- Certificates: status, issuer, expiry, retry; a failed issuance says why.
- Tunnels: connected peers, last handshake, and what a dropped tunnel looks like.
- A healthy container behind a missing route is a finding: check the edge, not just the container.

## Settings

Account and sessions, alerts (test send reports a real result), preferences (persist, dark mode readable), secrets (masked, rotation, audit trail), registries (credentials masked, connection test), integrations (GitHub app state, disconnect, webhooks, delivery log with response codes, callback error states), node (agent identity/version/heartbeat), usage (quotas, overage, reset date).

Broken when: a toggle does not persist after reload, a test button reports success without sending, or a callback with a bad state renders a blank page.

## Inbox

Incidents: severity, acknowledge, resolve, empty inbox, an incident that went stale. Verify the acknowledgement persists and appears in activity.

## Cross-area invariants

- Same fact, same number, everywhere. If two screens disagree, that is a P1 with both screens as evidence.
- Tenant isolation: ids from another project or account never render.
- Every mutation is visible in the audit trail and in activity.
- Every list restores its URL state on reload and back/forward.
- Every destructive action is confirmed, named, and reflected immediately.
