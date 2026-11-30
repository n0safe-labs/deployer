---
name: deployer-audit
description: Test and audit the Deployer platform the way an operator uses it — every screen in a real browser, every state, every primary flow — then verify what the browser shows against the API responses, service logs, job states and database. Use whenever asked to audit deployer, QA the console, click through every screen, check a deployment or rollback, or find broken pages and broken states. Requires browser-control capabilities; works with any agent that provides them.
license: MIT
compatibility: Needs a browser tool that can open pages, read them, and interact (navigate, read DOM/snapshot, click/type). Screenshots, page-JS execution, console and network capture, viewport emulation, and shell/log/database access unlock deeper checks; without them the audit runs in a stated reduced mode. See references/capabilities.md.
metadata:
  author: N0SAFE
  version: "2.0.0"
  repo: n0safe-labs/deployer
---

# Deployer audit

The job is to find what a real operator hits, in the order they hit it, and prove each finding twice: what the browser showed, and what the server said.

Two rules shape everything:

1. **The browser is the source of truth for behaviour.** A screen works only if a person can do the thing — not because the API returned 200.
2. **Every failure gets a second look in the logs.** A blank panel is usually a failed request; a request that failed without a log line is itself a finding.

This file says what to do, never which button to press in your tool. Use whatever browser-control tool this session has, and check what it can do first.

Findings are only worth reporting when they are reproducible. "Looks odd" is not a finding; "clicking Save leaves the button spinning and the list shows the old name, while the request returns 422 and the log says `name: too short`" is.

## Ground rules

- Read-only: no deploy, rollback, delete, scale, restart, prune, migration. The only writes allowed are inside a disposable sandbox project you create, and only after asking.
- Deploying and scanning spawn builds, containers and jobs. Keep it to one tiny sample app; clean up after yourself.
- Never paste secrets: env values, registry credentials, tokens, session cookies, PII from rows or logs. Quote the class of data, not the data.
- Sign-in, 2FA, passkey, step-up and captchas go to the human. Use the test account you were given; never impersonate a real user.
- Probe output is heuristic. Confirm visually before calling it a bug; otherwise label it "possible".
- Label every finding with the environment it came from. One stack per pass.

## Step 0 — Capability check (do not skip)

Read `references/capabilities.md`. Answer, and put the answers at the top of the report:

- Can I open a page, read it, and interact with it? (without all three, this audit cannot run — say so and stop)
- Can I screenshot, run JS in the page, read the console, read the network, emulate a viewport/theme/offline, open a second session?
- Can I run shell commands, read logs, query the database read-only, read repository files?

The browser tool may be Playwright/Puppeteer-based, a DevTools/extension bridge, a hosted browser agent, Selenium, or something else. Only the capabilities matter.

If C1, C2 or C5 from that file is missing, do not start. Say what you have, what you lack, and what it blocks:

> I cannot run deployer-audit: it needs a browser tool that can open pages, read them, and interact. This session can only [X]. Enable a browser tool with [Y] and I will continue.

Otherwise state the mode: **full** (browser + logs + data), **browser + logs**, **browser-only**, or **visual-only**.

If something is missing, say it plainly and name the consequence:

> I can drive the browser and read logs, but this session has no database access, so data-level checks (counts vs UI, tenant isolation in rows) will be unverified. I also cannot emulate offline, so offline states are skipped.

A missing capability is a limitation of the audit. Do not silently lower the bar or invent evidence.

## Step 0b — Establish what you are testing

Names, ports, routes and even the service split change over time. Never trust a name — including any name in this skill. List, then use what is actually running.

If you have shell access:

```bash
docker ps                       # containers present
docker service ls               # swarm services, if this host runs one
docker stack ls
docker compose ls
```

Then, without assuming:

- **Console URL** — ask the user, or read it from the ingress/proxy config that is running. Open it and confirm it is the console, not a sample app.
- **API base** — the origin the console calls (visible in the network capture once the page loads).
- **Stack shape** — compose or swarm, and which containers back the console.
- **Signed-in role** — the account you are auditing with. Many findings only exist for a non-admin.
- **Build** — commit or version shown in the UI or returned by the health/version endpoint.
- **Seed data** — at least one project, one service, one failed deployment, one pending invite. If they are missing, create the minimum in the sandbox project.

Record all of it at the top of the report. An audit against an unknown build is not reproducible.

If a command here names something that does not exist in the running system, find the equivalent. Do not guess a service name or a port.

## Step 1 — First impression

Open the console and spend two minutes before clicking anything:

- no framework error overlay, no blank shell, no flash of unauthenticated content;
- no console errors and no failed requests on load;
- title, favicon, fonts and icons load;
- navigation renders every area the role should see, and none it should not;
- no literal `undefined`, `NaN` or `[object Object]` in copy;
- no broken images;
- at 390 px wide, no horizontal scroll and no clipped primary action.

Capture a screenshot and run the probe (below). If the shell is broken, stop: report the shell itself and settle the environment before auditing screens.

**Before the first click**, keep one session for the whole pass, start console and network capture, and record the start time — you need that window later to pull logs.

**The probe.** `scripts/page-audit.js` beside this file. If the session can execute JavaScript in the page, run that file as-is on every navigation, state change and interaction that should have updated the page. It reports blank pages and error surfaces, `undefined`/template leaks, unresolved keys, broken images, horizontal overflow, clipped text, stuck loaders, unlabeled and zero-size controls, dead links, blocking overlays, duplicate ids, low contrast, API 5xx and slow calls — plus `capturedAt`, the timestamp you use to pull the matching log slice.

If the session cannot run page JavaScript, say so and use the manual checklist in `references/capabilities.md`. Do not pretend the probe ran.

## Step 2 — Build the coverage map

Walk the navigation and list the routes it actually links. Do not infer routes from this document; infer them from the app.

The product areas you should expect to find (names may differ):

| Area | What it is for |
|---|---|
| Sign-in / onboarding | the gate; invites, first-run setup |
| Home / overview | one verdict on platform health |
| Projects | the root object: environments, services, domains, databases, jobs, monitoring, previews, members, activity, settings, TLS |
| Services | a service across projects, and its build/runtime/logs/metrics/health/history/variables tabs |
| Releases | deployment queue, steps, history, insights, previews |
| Fleet | nodes, containers, services, images, volumes, networks, admissions, activity, events, membership |
| Access | users, roles, keys, invitations, audit, review |
| Network | DNS records, certificates, tunnels |
| Settings | account, alerts, preferences, secrets, registries, integrations, node, usage |
| Inbox | incidents and their lifecycle |
| Templates | project templates and create-from-template |

For each route, record: probed at which widths, which states were reachable, and pass / fail / blocked / not run. "Blocked" is honest; silently skipping is not.

Per-area checklists are in `references/coverage.md`.

## Step 3 — The per-screen loop

For every route: open it and let it settle, run the probe, take a screenshot, read console errors, read the network capture. Then actually use the screen.

**Every list screen**

- Rows render real data; counts in the header match the rows and the pager.
- Filters, search, sort and pagination change the URL; reload keeps them; a filter change returns to page 1; clearing filters keeps sort.
- A selection survives a page change only where the product intends it.
- Empty means "no such objects" and offers the create action. It must not mean "the request failed".
- Row click opens the right detail; deep link + reload works cold; an id that does not exist shows a not-found, not a crash.

**Every detail screen**

- Header identity (name, status, environment) matches the list and the API.
- Tabs and sub-pages deep-link independently.
- Numbers agree across pages: replicas vs tasks, members vs users, images vs running, certificates vs routes.
- Actions disabled by role explain why; they do not 403 on click.

**Every form**

- Empty submit and invalid values show inline errors at the field, and nothing is lost.
- Submit shows a pending state, cannot be double-submitted (watch the network for two writes), and the list/detail updates without a manual reload.
- Cancel and browser-back behave; unsaved changes warn where the product claims to.
- Server-side rejections surface a readable message, not a generic failure or a silent no-op.

**Every status surface**

- Statuses are the real vocabulary (for deployments: awaiting approval, queued, building, deploying, success, failed, cancelled) and never a generic "running/error".
- Stale data is marked stale or refreshed. A page left open must not keep claiming healthy after the stack changed.
- Partial failure is named: "couldn't read nodes" is not "no nodes".

**Every stream** (logs, events, metrics, deployment progress)

- It connects, pauses/resumes, reconnects after a drop, and does not duplicate or lose rows.
- Timestamps, ordering and units are labelled; a gap is visible, not silent.

## Step 4 — Force the states

A screen is not audited until you have seen it empty, loading, broken, and full of hostile data. Recipes are in `references/states-playbook.md`.

Use the product's real inputs as well as the browser's: a repository URL that does not exist, an image tag that cannot be pulled, a container that exits immediately, a health check that never passes, a port already in use, a domain that does not resolve.

Expectation, every time:

- error never renders as empty;
- loading never renders as zero;
- a disabled control never looks enabled;
- a failed read is named and retryable;
- long names and huge log lines wrap, truncate with an ellipsis, or scroll — never widen the page or overlap a neighbour.

## Step 5 — Primary flows

Static screens hide the good bugs. Walk each flow to the end, with the browser, the network capture and the logs open together.

1. **Create → deploy → run.** New sandbox project, one trivial service, deploy. Watch every status transition in order, the log stream, the health result, then open the deployed URL. The service must actually serve traffic, not just report success.
2. **Fail a deploy.** Point it at a broken source, a missing image, a failing health check, a taken port. The failure must be specific, the retry must work, and the half-created resources must not linger.
3. **Rollback.** Deploy a change, roll back, confirm the previous revision serves again and the history is honest.
4. **Cancel and duplicate.** Trigger twice: one job, no double build. Cancel mid-build: cancelled state, no orphan container.
5. **Approval gate.** If production deployments require approval, a non-approver must be blocked with an explanation, and the approver must unblock it.
6. **Domain → certificate → traffic.** Add a hostname, follow DNS and certificate states, confirm HTTPS, then a wrong host still 404s at the edge.
7. **Scan an image.** Start a security scan, watch progress, read the result, confirm the scan container is cleaned up.
8. **Second account.** Invite, switch role, verify the UI gates actions and the API enforces them.
9. **Delete.** Remove the sandbox service/project; routes, containers and rows must all disappear.

At each step capture: the screen, the request and its status, the log line, the job/queue state, and the row in the database.

## Step 6 — Verify in the backend

Full recipes in `references/logs-and-backend.md`. Minimum, if the capability exists:

- Pull logs for the exact window you clicked. Find the component that handled the request; never assume its name.
- Correlate by request id in the response headers, else by method + path + status within a few seconds.
- Every 5xx seen in the browser must exist in the logs. If it does not, the observability gap is the finding.
- Check task/restart state and health endpoints for the component behind the screen.
- Read-only database cross-check: the object you created exists with the right tenant, the list you see matches a count, the status you see matches the row.
- Disk and image space: a full host presents as random, unrelated deploy failures.

Without log or database access, stop at symptoms and say the cause is unverified.

## Step 7 — Parallelize by area

Only if the session can run subagents or independent browser sessions. Split by **area**, never by viewport: `projects`, `fleet`, `access + network + settings`, `release/lifecycle`, one on the backend/logs. Each gets its own session, its own log window, the console URL, the sandbox project, the probe path and these ground rules, and returns structured findings with evidence. Cap at 3–5 browser agents; the coordinator dedupes and writes the one report.

Never split a single flow (deploy, rollback, invite) across agents. Without subagents, run the areas in sequence and say so.

## Step 8 — Report

Write one report plus a `findings.json`, the screenshots and the log extracts:

```markdown
# Deployer audit — <env> — <build> — <date>
## Verdict
One paragraph: ship / ship with caveats / do not ship, and the single biggest risk.
## Environment and mode
Stack shape, build, account roles, seed data, and which capabilities this audit had.
## Coverage
Matrix: area → routes → widths → states → backend checked. Say what was blocked and why.
## Platform signals
Restarts, failed tasks, health, disk, 5xx counts, slowest calls, log gaps.
## P0 / P1 / P2 / P3
## Flows
Table: flow → result → evidence (screen, request, log, row).
## Blocked / not covered
```

Each issue: title · severity · area · route · width/theme · selector or request · evidence (screenshot path, status, log line with timestamp) · repro steps · suspected cause. Put the symptom first and the cause second. If you cannot reproduce it twice, drop it.

Severity: P0 unusable or wrong-tenant data; P1 a primary flow or a whole plane broken; P2 a broken state a user will hit, misleading status, slow endpoint; P3 polish.

## Limits — say them in the report

- One browser engine; other engines need their own pass.
- UI checks are heuristics; contrast is approximate.
- Destructive paths are limited to the sandbox project.
- A single-node stack cannot prove multi-node placement, failover or admission behaviour.
- No load, penetration or dependency-vulnerability testing; those are separate audits.
- Older audit notes and status docs drift — verify every claim against the running build.
