# Gitea code provider: accounts, browsing, signed webhooks and PR previews

> **Status:** implemented on `rewrite-v3`.
> **Scope:** fleet's Gitea account API, repository browsing, the runtime push trigger it feeds,
> the runtime clone credential, and the pull-request preview lifecycle. Code:
> `apps/api/tier/fleet/src/modules/providers/code/gitea/`,
> `apps/api/tier/runtime/src/modules/providers/code/gitea/`, and
> `apps/api/tier/runtime/src/modules/deployment/triggers/gitea-push-trigger.source.ts`.

## What exists

| Piece | Where |
| --- | --- |
| Account CRUD + status | `POST/PATCH/DELETE /gitea/apps`, `GET /gitea/apps` |
| Repository / branch / tag browsing | `GET /gitea/repos`, `.../branches`, `.../tags` |
| Gitea API client (`/api/v1`) | `gitea/services/gitea-api.client.ts` |
| `POST /webhooks/gitea` | `gitea.webhooks.controller.ts` |
| Signature + idempotency guard | `providers/middleware/gitea-webhook-auth.middleware.ts` |
| Durable delivery ledger | `gitea_webhook_events` (unique `delivery_id`) |
| Push → deployment | fleet relays to runtime; `GiteaPushTriggerSource` applies policy |
| PR preview → deployment/teardown | `gitea-webhook-dispatch.service.ts` reuses the preview stack |
| Preview feedback (commit status + PR comment) | `gitea/services/gitea-preview-reporter.service.ts` |
| Clone credential | runtime `GiteaCredentials` reads `gitea_apps` |
| BFF screen contract | `integrations/gitea-accounts` + `giteaAccounts` on `gitProviders` |

## Setup

1. Create an access token in Gitea: **Settings → Applications → Generate New Token**. The token
   needs repository read access; a private repository additionally needs the user to be able to
   read it. For preview feedback it also needs write access (see
   [Required token scopes](#required-token-scopes)). If the instance offers token scopes, include
   `read:user` (or `all`) so the account can be validated with `GET /api/v1/user` and its login
   recorded for clones.
2. Add the account through the Gitea account BFF endpoints (`/integrations/gitea-accounts`) or
   fleet's `POST /gitea/apps` (the dashboard's GitLab sheet does not render a Gitea form yet —
   see Limitations):
    - **Name** — an operator label, unique among Gitea accounts.
    - **Address** — the instance root, `https://gitea.example.com` or a subpath such as
      `https://example.com/gitea`. Only `http(s)` is accepted; query strings, fragments and
      embedded credentials are refused.
    - **Access token** — validated immediately with `GET /api/v1/user`. The login Gitea
      answers is stored so git-over-HTTP clones can authenticate.
    - **Webhook secret** — optional at creation, but a delivery fails closed until one is stored.
3. The detail panel shows the **Webhook URL** (`<public API>/webhooks/gitea`). It is `null`
   until the node has a public access point (System → Node Network & Reachability).
4. In each Gitea repository: **Settings → Webhooks → Add webhook → Gitea**.
    - Target URL: the value from the detail panel.
    - HTTP method `POST`, content type `application/json`.
    - Secret: the same value stored on the account.
    - Trigger: **Push events** and **Pull request events**.
5. Gitea sends a test delivery once saved. The account row shows the last verified delivery and
   the newest active preview for a service under the account.

`PATCH /gitea/apps/{id}` accepts a new URL/token (both are re-validated), a new secret, `null` to
clear the secret (webhooks fail closed again), and `isActive` to pause the account. A paused
account is still listed but is not used for browsing or cloning.

## Verification and idempotency

Gitea signs the raw request body with HMAC-SHA256 and sends:

| Header | Meaning |
| --- | --- |
| `X-Gitea-Event` | Normalized event name (`push`, `pull_request`, …) |
| `X-Gitea-Delivery` | UUID for this delivery; the idempotency key |
| `X-Gitea-Signature` | Bare lowercase hex HMAC-SHA256 of the raw body |
| `X-Hub-Signature-256` | The same digest as `sha256=<hex>` (GitHub-compatible fallback) |

The guard:

1. Reads `x-gitea-event` (falling back to the payload's `event_type`, PR action or `ref`).
2. Requires `request.rawBody`; re-serializing the parsed JSON would not verify the signed bytes.
3. Compares the signature with **every active account's** secret in constant time (both values
   are SHA-256 hashed and compared with `timingSafeEqual`, so length is not leaked). It does not
   exit at the first match.
4. Chooses the account whose configured URL is a prefix of the payload's
   `repository.html_url` (longest match), so several self-hosted instances can coexist.
5. Claims the delivery durably before the handler runs:
    - `X-Gitea-Delivery` when present, else
    - a SHA-256 fingerprint of event + repository + branch/PR + commit/action.
      The unique index on `gitea_webhook_events.delivery_id` makes the first `INSERT` the claim;
      a retry conflicts and is acknowledged as `duplicate_delivery` without dispatching.

No secret configured, a missing raw body, a missing signature and a mismatched signature all fail
**closed** with 401 before anything is claimed or deployed. A valid signature for a project outside
every matching account also fails closed.

## Event coverage

### Push

- Tags, deleted branches (all-zero `after`) and missing commits are acknowledged as skipped.
- A `[skip deploy]` / `[skip ci]` marker in the head commit or any commit message skips the push.
- Everything else is relayed to the runtime trigger registry with `provider: "gitea"`,
  `eventName: "push"`. The `gitea-push` source resolves `repository.html_url` to linked services
  (`providerConfig.sourceUrl`) and applies the same policy as GitHub/GitLab pushes:
    - project branch triggers,
    - the service's tracked branch,
    - `watchPaths` against the per-commit `added`/`modified`/`removed` lists,
    - environment pause, service↔environment enablement, and the saved
      `autoDeployEnabled` / `webhookEnabled` / `autoSyncEnabled` toggles.
- The deployment source is `{ sourceType: "gitea", repositoryUrl, branch, commitSha }`; the
  runtime's Gitea checkout resolves it with the account token.

### Pull request

Actions are read from Gitea's `action`:

| Action | Result |
| --- | --- |
| `opened` | Create preview (`preview-pr-<number>`) and deploy `refs/pull/<number>/head` |
| `reopened` | Update the same preview/deployment |
| `synchronized` (new commits) | Update the same preview/deployment |
| `edited` | Update the same preview/deployment |
| `closed` + `merged: true` | Tear down the preview with the merge trigger |
| `closed` | Tear down the preview with the close trigger |
| `label_updated`, `assigned`, `milestoned`, … | Acknowledged and ignored |

Preview creation reuses `PreviewProvisioningService` / `PreviewEnvironmentStore`:

- admission (project preview quota) runs **before** a deployment or DNS record exists;
- the preview row records the PR URL and the deployment id, so close/merge can release exactly
  that deployment through `DeploymentTriggerGateway.teardownPreview`;
- branch, PR number and commit are stored in the preview metadata for the console.

Gates applied to open/update/reopen only (a close still tears down):

| Gate | Reason | Behaviour |
| --- | --- | --- |
| `[skip deploy]` / `[skip ci]` in title or body | `marker:<marker>` | skip preview |
| label `skip deploy`, `skip-deploy`, `no deploy`, `no-deploy`, `deploy:skip`, `preview:skip` | `label:<label>` | skip preview |
| draft (`draft: true`, or a `Draft:`/`WIP:` title) | `pr_draft` | skip preview |
| fork (`head.repo` different from `base.repo`, `fork: true`, or a deleted head repo) | `pr_fork_not_supported` | skip preview |

Fork PRs are refused on purpose: the runtime's fork provenance gate understands GitHub payloads
only, and building an untrusted fork without the project's explicit opt-in would silently bypass
that gate. This is a reported limitation, not a silent fallback.

## Preview feedback (commit status + PR comment)

Every preview outcome is reported back to the pull request by
`gitea/services/gitea-preview-reporter.service.ts`:

| Outcome | Commit status (`context` = `deployer/preview`) | PR comment |
| --- | --- | --- |
| create/update queued | `success` with `target_url` = preview URL | one comment, edited in place |
| deployment could not start, or the queue refused it | `failure` (Gitea has no `failed` state) | same comment, edited to the failure |
| closed or merged | none — the preview is gone | edited to `Preview removed (close)` / `(merge)` |

- The reporter resolves the account from the repository's web URL (longest active account prefix)
  and reads the decrypted token from `gitea_apps`. It authenticates with
  `Authorization: token <token>`.
- Gitea's commit-state vocabulary is `pending` / `success` / `error` / `failure` / `warning`;
  the reporter maps its internal `failed` to `failure`. The status context is `deployer/preview`.
- One comment per pull request, marked `<!-- deployer-preview -->`. A bounded scan (three pages of
  50) finds the marker and edits that comment; otherwise it posts a new one. Closing or merging a
  PR never posts another commit status.
- Reporting is **best effort**. The dispatcher recovers the reporter's failure and logs a warning,
  so a Gitea API error never changes the webhook acknowledgement or undoes the preview. Every
  request has a 10 s abort timeout. The token travels only in the header — never in a URL, body,
  error message or log line.
- A repository outside every active account gets no feedback: the report is skipped and the
  dispatch still succeeds.

### Required token scopes

| Scope | Why |
| --- | --- |
| `read:repository` + `write:repository` | commit statuses, and repository browsing/clone access |
| `read:issue` + `write:issue` | PR comments (Gitea models PR discussion as issue comments) |
| `read:user` | `GET /api/v1/user` account validation and the clone login |

Tokens created on an instance without scoped tokens (or scoped `all`) cover all of these. A
read-only token still deploys previews; its feedback calls are rejected and logged, and the
webhook remains acknowledged.

## Clone credentials

`GiteaCredentials` matches the repository URL by host against active `gitea_apps` rows and returns
a token credential. Gitea's git-over-HTTP authentication is Basic auth with a **real login** and
the token as the password, so the account row stores the login returned by
`GET /api/v1/user`. Accounts created before that was recorded fall back to Gitea's documented
`oauth2` username convention.

The credential travels in the git child process environment as an `http.extraHeader`
(`AUTHORIZATION: basic base64(username:token)`) — never in the repository URL, the argv or a log
line. An ssh remote is not given this token.

## Repository browsing

`GET /gitea/repos?accountId=&page=&limit=` lists repositories visible to the token through
`GET /api/v1/user/repos`. `GET /gitea/repos/{owner}/{repo}/branches` and `.../tags` list one
repository's refs.

- One call returns one page. `limit` is clamped to 1..50; `page` is bounded.
- `nextPage` is `null` at the end. It uses Gitea's `X-Total-Count` when sent, otherwise a full
  page means "there may be more" (`truncated: true`).
- A named `accountId` that is unknown is 404 and an inactive account is 400; no call silently
  swaps in another account.
- With no `accountId`, the first active account is used.
- The token is sent as `Authorization: token <token>` and is never returned, logged or put in a
  URL. `401`/`403` answer "Gitea rejected the stored access token".

## Limitations (reported honestly)

1. **Single-service previews.** A Gitea PR deploys each linked service individually at the PR ref.
   The whole-dependency-graph preview-RUN plan remains GitHub-specific.
2. **No fork previews.** See the fork gate above; there is no project opt-in for Gitea forks.
3. **Preview feedback is best effort.** A status or comment failure is logged as a warning and is
   not retried; there is no outbox. The preview itself is unaffected and the PR may be missing the
   latest note until the next delivery or a manual retry.
4. **`github_deployment_rules` are GitHub-only.** Gitea pushes use branch triggers, watch paths
   and the environment/service toggles; the per-project rule table is not evaluated.
5. **Branch previews from `providerConfig.previewBranches` are GitHub-only.** A Gitea push to a
   preview-pattern branch goes through the normal push path (deploy or skip).
6. **Older deliveries without `X-Gitea-Delivery`** are deduplicated by a fingerprint. Two
   genuinely different deliveries with the same repository/branch/commit/action are the same event
   by definition and collapse.
7. **One preview name per PR number.** `PreviewNaming` uses `pr-<number>` for every linked service,
   so a monorepo with several services linked to one repository maps them to the same preview host.
8. **Gitea signs with the raw body.** `POST /webhooks/gitea` must receive `application/json` and
   the body parser must keep `rawBody`; a proxy that re-encodes or strips the body makes every
   delivery fail verification.
9. **Gitea versions differ in payload spelling.** Gitea 1.20+ sends `pull_request.head.sha` and
   `repository.html_url`; the guards accept the GitHub-compatible fallbacks and acknowledge
   events they cannot classify rather than failing a delivery.
10. **The dashboard still renders GitHub and GitLab only.** The fleet contracts, the BFF
    `/integrations/gitea-accounts` procedures and `giteaAccounts` on `gitProviders` are ready,
    but the user-WIP dashboard integration pages were intentionally not edited. Until a Gitea
    sheet is added, accounts are created through the API and the status fields are not shown.
11. **Feedback needs a write-scoped token.** Statuses require `write:repository` and comments
    require `write:issue`; a read-only token (enough for cloning and browsing) silently lacks
    both. Both failures are visible in the logs as warnings, not as a webhook error.
12. **Only the first three comment pages are scanned.** A pull request with more than 150 comments
    before the bot's marker can get a second marker comment; the later event still edits the
    first marker it finds.

## Tests

- `gitea-api.client.spec.ts` — token header, `/api/v1/user`, pagination and `X-Total-Count`,
  branches/tags, 401 and malformed answers, URL bound.
- `gitea-account.controller.spec.ts` — CRUD, URL normalization, token validation, duplicate name,
  pause/clear secret, list status.
- `gitea.webhooks.controller.spec.ts` — signature mismatch/missing/fail-closed, GitHub-compatible
  fallback, push relay, PR open/update/reopen/close/merge, fork/draft/label/marker gates, replay
  and derived delivery id, malformed payloads.
- `gitea-webhook-dispatch.service.spec.ts` — preview create/update, PR ref, teardown on
  close/merge, quota refusal, deploy failure, post-deploy admission refusal, feedback calls and
  the reporter-failure isolation.
- `gitea-preview-reporter.service.spec.ts` — marker create/update, pending/success/failure
  payloads, path/sha encoding, token header, 401/404/500, timeout, `removed` and no-account
  behaviour.
- `gitea-webhook-gates.spec.ts` — label/draft/fork/action normalization in isolation.
- `gitea-apps.repository.spec.ts` — account secret candidates, longest-prefix lookup and atomic
  claim.
- Runtime `gitea-credentials.service.spec.ts` — host matching, stored login, `oauth2` fallback,
  disabled accounts, ssh remotes.
- Shared `git-credential.spec.ts` — the Basic username and token stay in the child environment
  and are redacted from error text.
- Runtime `gitea-source-provider.service.spec.ts` — private/public validation and PR ref.
- Runtime `gitea-push-trigger.source.spec.ts` — tracked branch, watch paths, auto-deploy toggle,
  branch trigger → preview, tag/deleted/unlinked no-ops, commit provenance.

## Related

- `docs/architecture/35-gitlab-webhooks.md` — the sibling token webhook provider.
- `docs/architecture/26-deployment-execution.md` — the trigger registry and runtime execution.
- `docs/architecture/preview-mode.md` — preview policy and naming, independent of the provider.
