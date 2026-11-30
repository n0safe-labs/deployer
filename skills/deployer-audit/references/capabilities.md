# Capabilities — what this audit needs from the agent

This skill describes **what to do**, not how to do it. Any agent with browser control, whatever the tool is called, can run it. Before starting, check what the session actually has, because "audit" means different things depending on the answer, and a silent downgrade is worse than a stated gap.

Never invent a capability. If an action below is impossible in this session, say so up front, name the gap, and mark the affected findings as unverified.

## Browser capabilities

| ID | Capability | Needed for | If missing |
|---|---|---|---|
| C1 | Open a URL and wait for the page to load/settle | everything | **cannot run this audit** — stop and say so |
| C2 | Read the rendered page (text, DOM or accessibility snapshot) | every screen | **cannot run this audit** — stop and say so |
| C3 | Take a screenshot (viewport and full page) | evidence for visual bugs | continue, but every visual finding is "observed, not captured"; say so |
| C4 | Execute JavaScript in the page | the probe, forced states, long-data tests | use the manual checklist below; fewer findings, say so |
| C5 | Click, type, select, press keys, scroll | forms, flows, navigation | the audit is read-only: you can review screens, but not "does it work"; say so |
| C6 | Read console messages and uncaught errors | JS errors, CSP violations | lose a class of evidence; rely on network + UI; say so |
| C7 | Read network requests (method, URL, status, headers) | API verification, request-id correlation | lose status/id evidence; mark causes "likely"; say so |
| C8 | Emulate viewport, colour scheme, offline | mobile, dark, offline states | skip those states and list them as not covered |
| C9 | More than one tab or session | tenant isolation, second role | limit to one account; mark isolation "not tested" |
| C10 | Set a cookie/header or clear client storage | logged-out and edge cases | skip; do not disturb the user's real session |

## Backend capabilities

| ID | Capability | Needed for | If missing |
|---|---|---|---|
| B1 | Run shell commands on the host | discovery, health, runtime checks | browser-only audit; say the server side is unverified |
| B2 | Read service/container logs | the cause behind a symptom | you can still report symptoms, not causes |
| B3 | Read-only database access | data cross-checks, tenant checks | skip; note that data truth was not verified |
| B4 | An HTTP client (or browser tabs) | status/health checks, headers | use a tab per URL and read the result |
| B5 | Read files in the repository | find docs, config, service names | rely on discovery through the running system |

## The capability check

Answer these before the first click, and write the answers at the top of the report:

1. Which browser tool am I using, and which of C1–C10 does it actually support?
2. Can I run shell commands? Can I read logs? Can I query the database read-only?
3. What is therefore the **mode** of this audit: full (browser + logs + data), browser + logs, browser-only, or visual-only?

Report the mode to the user. Example:

> I can drive the browser (navigate, read, click, console, network, viewport emulation) and read container logs. I do **not** have database access in this session, so data-level checks (counts vs UI, tenant isolation in rows) will be marked unverified. I also cannot emulate offline mode, so offline states are skipped.

If C1, C2 or C5 is missing, do not start:

> This skill needs browser control that can open pages, read them and interact. This session can only [X], so I cannot audit the console. Enable a browser tool (or run me with one) and I will continue.

## Manual fallback without script execution (C4)

If you cannot run JavaScript in the page, you lose the probe's automatic checks. Cover these by inspection instead, on every screen:

- Framework error overlay or a crash/error surface.
- Literal `undefined`, `NaN`, `[object Object]`, or an unresolved key in copy.
- Images that did not render (missing, broken, zero-size).
- Horizontal scroll at 390 px; content overlapping a neighbour; text cut with no ellipsis.
- A spinner, skeleton or progress bar still visible after the page settles.
- Controls with no visible label, or a control that looks clickable but does nothing.
- Links that go nowhere, or buttons with no effect.
- A full-screen element (backdrop, banner) that swallows clicks.
- Contrast that is obviously unreadable, and tap targets too small to hit.
- Failed API calls in the network capture, and errors in the console.

State in the report that these were checked manually, so a reader knows the coverage.

## Degraded modes

- **No console/network capture:** still audit behaviour and visuals, but every backend claim becomes "suspected". Do not present a cause as fact.
- **No screenshots:** keep the findings, drop the image evidence, and say the visual state was not captured.
- **No logs:** report browser symptoms only; add a "server side not verified" section rather than guessing.
- **No second account:** tenant isolation is listed as untested, never implied to pass.
- **No emulation:** the viewport/theme/offline rows in the coverage matrix are marked "not run", not "pass".

The rule is the same everywhere: a missing capability is a limitation of the audit, not a reason to lower the bar silently.
