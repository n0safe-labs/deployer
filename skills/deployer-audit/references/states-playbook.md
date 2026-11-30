# States — how to force each one

A screen is not audited until you have seen it empty, loading, broken, and full of hostile data. The recipes below are actions. Use whatever your browser tool provides; when it cannot do one, skip it and mark the state "not run" in the coverage matrix. Do not claim a state you did not see.

Reset between states by reloading the page: page scripts die with the document, so a reload undoes most of these.

## Empty

- Search and filters with impossible input (`zzzz`, `~~~`, a 200-character string, emoji).
- Impossible combinations: start date after end date, min greater than max, an enum value that does not exist.
- Pagination edges: page 0, the last page plus one, a page after deleting the last row.
- A new sandbox project and a brand-new service, before anything was deployed.
- An object with no children: service with no deployments, project with no members, user with no sessions.

Expect: a styled empty state that says what is missing and offers the next action. Header chrome, columns and filters stay. Create actions that need prerequisites are disabled with a reason.

Fails when: the empty state is a blank rectangle, the table disappears, the pager offers dead pages, or the create button opens a form that cannot submit.

## Loading

Two ways, depending on what the tool can do:

1. **Freeze first paint.** Start the navigation and capture the page before it settles (most tools expose "commit" or "domcontentloaded" waiting, or a screenshot immediately after navigation).
2. **Slow the client.** Run this in the page (requires page-JS execution), then navigate within the app so the patch applies. A full reload removes the patch.

```js
const f = window.fetch;
window.fetch = (...a) => new Promise(r => setTimeout(() => r(f(...a)), 4000));
"patched"
```

Expect: skeletons that match the final layout, buttons disabled or honest while pending, no layout jump that moves the primary action under the cursor.

Fails when: a spinner never resolves, the page shows "0" or "empty" while loading, or controls are usable before data arrives.

## Error

- Bad ids: a detail page for something that does not exist, an id with the wrong format, an id belonging to another tenant (expect not-found, never the object).
- Malformed parameters: `?page=-1`, `?sort=DROP`, empty filter values, duplicated keys.
- Network failure: put the browser offline (if the tool can emulate it), then trigger a retry, save, refresh or deploy. Capture the result before going back online.
- Server failure without a server — run this in the page, then trigger the action:

```js
const f = window.fetch;
window.fetch = (...a) => Promise.resolve(new Response('{"error":"boom"}', { status: 500, headers: { "content-type": "application/json" } }));
"patched"
```

Expect: the error is named, contained, and offers a retry; the rest of the page still works; no data-loss pretence.

Fails when: the error renders as an empty list, a toast vanishes and the action is lost, retry does nothing, a raw stack or `[object Object]` leaks, or the page stays stuck loading.

## Failure inputs the product itself accepts

These are the states an operator actually creates, and the most valuable to test:

- Repository URL that does not exist, or a private repo without credentials.
- Image name or tag that cannot be pulled.
- A container that exits immediately (bad command) or crashes on start.
- A health check that never passes (wrong path, wrong port, app not listening).
- A port already bound on the target.
- A hostname whose DNS does not resolve, and a hostname already taken.
- A build that exceeds the step timeout.
- A deployment that requires approval, attempted by a non-approver.

For each: the failure must be specific ("pull access denied for image X"), land on the object that failed, be visible after reload, and offer retry or cleanup. Half-created resources must not linger.

## Long and hostile data

Run this in the page (requires page-JS execution), then re-probe at 320 px wide:

```js
const long = "LONG".repeat(80) + " end";
const els = [...document.querySelectorAll("input[type=text],textarea")].slice(0, 3);
els.forEach(el => { el.focus(); el.value = long; el.dispatchEvent(new Event("input", { bubbles: true })); el.blur(); });
els.length
```

Also: one 300-character unbroken word, digits with no spaces, emoji and mixed-direction text, a 10 KB line in a log viewer, 200-character domain names and image tags.

Expect: wrapping or ellipsis, no horizontal page scroll, no overlap, no button pushed off screen, tables that scroll inside their own frame.

Without page-JS execution, paste long values by hand into the visible fields — slower, same result.

## Permission

- A second account with the lowest useful role (viewer or member), if a second session is available.
- Every destructive or admin action: hidden, or disabled with a reason. Never a button that 403s on click.
- Direct URL access to an admin area: a clean refusal or redirect, never a half-rendered shell.
- An action allowed by the UI must succeed; an action denied by the UI must be denied by the API when forced.

Without a second account, mark permission and tenant checks "not tested".

## Fresh install

Only on a disposable environment: the first-run path from an empty database to a working project. Check that every step is resumable, that a reload does not restart it, and that the console does not pretend to have data it does not.

## Stale and partial

- Leave a list open, change the same object in another tab or through the API, then come back: stale data must be marked or refreshed, not silently trusted.
- Kill or stop one backing component (only if it is disposable and you can restore it): the page must name what it could not read and keep the rest usable.

## Unauthorized deep link

The browser shares the user's cookies, so a fresh tab is still signed in. To test the logged-out path without disturbing the real session, clear only a client-side token and reload (requires page-JS execution):

```js
sessionStorage.clear(); localStorage.removeItem("token"); location.reload(); "cleared"
```

Tell the user you cleared the session, and restore it by signing in again through the human.

## Cleanup

Delete what you created in the sandbox, stop any service you started, reset any emulation you applied, close extra sessions, and note in the report which state required restoring something.
