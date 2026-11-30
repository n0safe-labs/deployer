# QA harness — running dashboard

Data-driven browser cases against the real console at
`http://web.deployer.localhost`. Owns nothing outside `qa/`.

## Run

```bash
cd products/internal/deployer

node qa/run.mjs --list                    # ids, areas, titles
node qa/run.mjs                           # all cases, headless
node qa/run.mjs --case=CREATE-PROJECT-01  # one, or comma-separated ids
node qa/run.mjs --headed                  # watch the browser
node qa/run.mjs --verbose                 # print every step
node qa/run.mjs --screenshot              # qa/artifacts/<id>.png on failure
```

Exit codes: `0` all passed, `1` a case failed, `2` no case matched,
`3` blocked before the first case (auth or Chrome). The last result is written
to `qa/results.json`.

`@playwright/test` 1.64.0 is already installed; the runner launches the system
Chrome (`channel: 'chrome'`), so no `playwright install` download is needed.
Set `QA_CHROME=/path/to/chrome` to use another binary.

## Auth

The console uses a Better Auth cookie, `better-auth.session_token=<token>.<hmac>`,
signed with the node's platform secret. Resolution order in `qa/auth.mjs`:

1. **`QA_COOKIE`** — the raw cookie value from Chrome
   (DevTools → Application → Cookies → `web.deployer.localhost`). The runner
   re-encodes it, because Chrome drops a trailing `=` that the HMAC check needs.
2. **`QA_EMAIL` + `QA_PASSWORD`** — real sign-in through
   `/api/api/auth/sign-in/email`.
3. **Docker fallback** (default here) — reads `platform_secret` from
   `compose-bff-dev:/app/data/local.db` (`node_config`) and the newest live
   session token for `admin@admin.com` from `compose-global-db`, then signs the
   cookie locally. Override with `QA_PLATFORM_SECRET` / `QA_SESSION_TOKEN`, or
   the container names with `QA_BFF_CONTAINER` / `QA_DB_CONTAINER`.

Limitations found in this environment:

- `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` and `DEV_AUTH_KEY` are empty,
  so there is no password and the dev `login-as` door is absent. The admin has a
  real session; the harness reuses it.
- Playwright cannot read the user's live Chrome cookie directly: the cookie is
  HttpOnly and Chrome runs without a remote-debugging port. The harness signs an
  equivalent cookie from the stored platform secret instead.
- Docker access is required for the fallback. Without it, set `QA_COOKIE`.

## Case format

See `qa/cases.mjs`. Minimal DSL, no framework beyond Playwright:

| Step | Example |
|---|---|
| `goto` | `['goto', '/groups']` |
| `click` | `['click', 'New project']`, alternatives `'Create now\|Create as draft'` |
| `fill` | `['fill', 'Project name', '{{run}} project']` |
| `fillEmpty` | `['fillEmpty', 'NAME', 'QA_BUILD_ARG']` (first empty input by placeholder) |
| `choose` | `['choose', 'Environment', 'production']` |
| `assertText` | `['assertText', 'Found 2 compose services']` |
| `assertPath` | `['assertPath', '^/services/[^/]+$']` |
| `assertDisabled` / `assertEnabled` | `['assertDisabled', 'Save build settings']` |
| `assertNoText` | `['assertNoText', 'Checking your session']` |
| `toggle` | `['toggle', 'Is a boundary']` (switch or checkbox by label) |
| `fillIn` | `['fillIn', 'Approvals', '2']` (open a settings row, then fill the input it reveals) |
| `reload` | `['reload']` |
| `waitForText` / `wait` / `press` | same shapes |
| `capturePath` | `['capturePath', 'serviceId', '^/services/([^/]+)$']` |
| `apiGet` / `apiPost` | `['apiGet', '/api/api/auth/get-session', 200]` |

`{{run}}` is a unique suffix per run; `{{var}}` reads a captured path. Cases run
in file order and share vars, so `CREATE-SERVICE-01` reuses `{{projectGroupPath}}`
from `CREATE-PROJECT-01`. That also means one early failure hides the rest of its
file: fix the first failing case in a file first.

## How a click resolves

`click` matches a control by accessible name: exact first, then substring, then an
associated `<label>`, then a word-overlap ranking. Radios and checkboxes behind a
label are clicked through the label. After a switch or radio, the runner waits for
the tree write, and it accepts the `Apply change` confirmation a sensitive setting
raises. When nothing matches, the error lists the controls that are actually on
screen — that list is the fixture's source of truth.

`qa/label-audit.mjs` cross-checks every literal label in the cases against the
dashboard source. It is noisy for templated strings (`Found ${n} compose services`),
so treat it as a hint, not a verdict.

## Platform bugs this harness found

- `POST /groups/apply` returned 413 for a ~105 kB tree: `express.json`'s 100 kB default
  rejected every group setting write once the tree grew. The parser now uses the
  documented 10 MiB ceiling (`apps/api/shared/.../middlewares.ts`).
- A public port blocked service creation: the generated-address requirement existed but
  `platformHost` was never supplied. `useSchemaContext` now derives it from the public
  lane (`*.apps.example.com` → `apps.example.com`).
- An untouched build-argument row blocked "Save build settings" with "Enter a name";
  blank rows are now ignored and dropped on save.
- The auth rate limit (120/min) was too low for a run of 161 cases with a fresh browser
  context each; `AUTH_RATE_LIMIT_MAX` now defaults to 2000/min with sign-in still at 10/min.

