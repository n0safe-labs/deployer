# 38 — Bitbucket Cloud code provider

Bitbucket Cloud is a first-class CODE source provider: a workspace account can
clone private repositories, receive signed webhooks, deploy pushes and run pull
request previews through the same preview lifecycle as GitHub and GitLab.

The provider was implemented in new files while the Gitea provider was landing
in parallel. **[`BITBUCKET-WIRING.md`](../../BITBUCKET-WIRING.md)** at the repo
root lists the one-line registration changes that make it reachable; this page
describes the model and the behaviour.

## Account model

A Bitbucket Cloud account is a **workspace** plus a credential:

| Field            | Purpose                                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`           | Operator-facing label (unique).                                                                                                                          |
| `workspace`      | Bitbucket Cloud workspace slug (`acme`). The account identity, because every repository lives at `bitbucket.org/<workspace>/<repo>`. Unique per account. |
| `username`       | Bitbucket username for app-password / API-token Basic auth. Null for a token-only access-token row.                                                      |
| `authType`       | `app_password` (Basic) or `access_token` (Bearer API, `x-token-auth` git).                                                                               |
| `access_token`   | App password or access token. Encrypted at rest. Never returned by the API.                                                                              |
| `webhook_secret` | HMAC secret for `X-Hub-Signature`. Encrypted at rest, nullable. The guard fails closed until it is set.                                                  |
| `is_active`      | Pause the account without deleting its credential.                                                                                                       |

The derived status shown by the API is one of:

- `ready` — active and a webhook secret is stored;
- `webhook_missing` — active but deliveries would be refused;
- `disabled` — `is_active = false`.

The API surface is `providers.code.bitbucket.*`: account CRUD plus bounded
workspace/repository/branch/tag browsing and the webhook endpoint. Secrets are
validated against `GET /2.0/workspaces/{workspace}` on create and whenever the
workspace or credential changes. A pause or rename never calls Bitbucket.

### Credential choice

- **App password (legacy)** — HTTP Basic. REST sends
  `Authorization: Basic base64(username:secret)`; git sends the same username
  and the secret as the password.
- **Repository/project/workspace access token** — REST sends
  `Authorization: Bearer <token>`; git uses the documented static username
  `x-token-auth` and the token as the password.

Atlassian is retiring app passwords during 2026; access tokens are the forward
path. Both shapes remain supported so existing installations keep working.

The runtime clone credential carries `{ kind: 'token', token, username }`; the
username is `x-token-auth` for an access token and the stored username for an
app password. It travels in the child-process git config only — never the URL,
argv or a log line.

## Webhook security

`POST /webhooks/bitbucket` accepts deliveries with:

| Header            | Use                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `X-Event-Key`     | `repo:push`, `pullrequest:created`, `pullrequest:updated`, `pullrequest:fulfilled`, `pullrequest:rejected`, … |
| `X-Hub-Signature` | `sha256=<hex>` HMAC-SHA256 over the **raw** request body                                                      |
| `X-Hook-UUID`     | The webhook's own UUID (stable; not a delivery id)                                                            |
| `X-Request-UUID`  | A per-request UUID (may change on retry; not used as the idempotency key)                                     |

The guard (`providers/middleware/bitbucket-webhook-auth.middleware.ts`):

1. **Requires the raw bytes.** It never re-serializes the parsed body. The
   shared body parser must retain `x-hub-signature` bodies exactly as it retains
   GitHub's `x-hub-signature-256` (see the wiring note).
2. **Verifies every active account's secret, with no early exit,** using
   `crypto.timingSafeEqual` over fixed-length HMAC digests. This is fail-closed:
   no configured secret, a missing header, a malformed digest or a mismatch is
   `401`.
3. **Binds the payload to the account's workspace.** A valid secret proves the
   delivery is ours; it does not let a webhook speak for a repository in another
   workspace. The repository's workspace must equal the matching account's.
4. **Claims the delivery durably.** `bitbucket_webhook_events.delivery_id` has
   a unique index; the first INSERT wins and every retry conflicts and is
   skipped, surviving a process restart.

### Idempotency key

Bitbucket has no delivery id that survives a retry. The guard derives a stable
SHA-256 fingerprint from the event key and the facts that make two deliveries
the same event:

- push: repository UUID / `full_name`, and each change's old/new ref names,
  commit hashes and `closed`/`forced` flags;
- pull request: repository, PR id, state, `updated_on` and source commit hash.

The `X-Request-UUID` is deliberately not part of the key: a retry that changes
it must still collapse.

## Events

### `repo:push`

- Branch changes only. Tags, deleted branches and missing commits are
  acknowledged and skipped before the runtime call.
- Skip markers (`[skip deploy]`, `[skip ci]`) in the head/commit messages skip
  the whole delivery.
- Fleet attaches the changed paths from Bitbucket's `diffstat` endpoint when an
  active account can read them; the relay then applies the same branch,
  environment-trigger, tracked-ref, watch-path, pause/enablement and
  auto-deploy rules as the GitHub and GitLab push sources.
- If the diffstat is unavailable, the push still relays and deploys
  conservatively (the GitHub/GitLab rule for a truncated event), rather than
  silently dropping a real push.
- The runtime `bitbucket-push` source resolves the repository to linked
  services and returns one trigger per service/branch/commit; duplicates in one
  delivery are collapsed.

### `pullrequest:*`

| Event key                                          | Preview action                                    |
| -------------------------------------------------- | ------------------------------------------------- |
| `pullrequest:created`                              | Create/update the preview from the source commit. |
| `pullrequest:updated`                              | Re-deploy the preview from the new source commit. |
| `pullrequest:fulfilled`                            | Tear down through the merge path.                 |
| `pullrequest:rejected`                             | Tear down through the close path.                 |
| anything else (`approved`, `changes_requested`, …) | Acknowledged, no side effect.                     |

Creation gates:

- **Skip marker** in the title or description (`[skip deploy]`, `[skip ci]`);
- **Skip label** (`no-deploy`, `skip-deploy`, `preview:skip`, …) when the
  payload/relay carries a label list. Bitbucket Cloud has no native PR labels;
  the gate exists for relays and future payloads and never silently ignores a
  list that is present;
- **Draft** (`draft: true` or a `Draft:`/`WIP:` title prefix);
- **Fork** — the source and destination repository identities differ (or the
  source repository is missing). Fork previews are refused: the runtime's
  preview fork provenance is GitHub-only today.

Close/merge events are never gated by draft/fork/label/title: teardown must
still release what an earlier preview created.

The preview is a single-service deployment of
`refs/pull-requests/<id>/from` with the source commit pin, named by the shared
`PreviewNaming` policy (`pr-<id>` under the service's shared zone). Quota
admission happens before a deployment or DNS record exists. Close/merge uses
the existing preview cleanup policy, route, DNS and runtime teardown.

## Preview feedback (build status + PR comment)

Every preview outcome is reported back to the pull request by
`bitbucket/services/bitbucket-preview-reporter.service.ts`:

| Outcome | Build status (`key`/`name` = `deployer/preview`) | PR comment |
| --- | --- | --- |
| create/update queued | `SUCCESSFUL`, `url` = preview URL | one comment, edited in place |
| deployment could not start, or the queue refused it | `FAILED`, `url` = the pull request page | same comment, edited to the failure |
| closed or merged | none — the preview is gone | edited to `Preview removed (close)` / `(merge)` |

- The reporter resolves the account from the repository's web URL (longest workspace prefix) and
  reads the decrypted credential from `bitbucket_apps`. App-password rows use HTTP Basic; access
  token rows use `Bearer`.
- Statuses post to
  `/2.0/repositories/{workspace}/{repo}/commit/{sha}/statuses/build` with
  `pending → INPROGRESS`, `success → SUCCESSFUL`, `failed → FAILED`. Bitbucket requires `url`;
  the preview URL is used when one exists, otherwise the pull request page. The PR source branch
  is sent as `refname`, which is what associates the status with the pull request.
- One comment per pull request, marked `<!-- deployer-preview -->`, posted as
  `content.raw` through `/2.0/repositories/{workspace}/{repo}/pullrequests/{id}/comments`. A
  bounded scan (three pages of 100) finds the marker and edits that comment
  (`PUT .../comments/{id}`); otherwise it creates one. Close/merge never posts a new status.
- Reporting is **best effort**. The dispatcher recovers the reporter's failure and logs a warning,
  so a Bitbucket API error never changes the webhook acknowledgement or undoes the preview. Every
  request has a 10 s abort timeout. The credential travels only in the `Authorization` header —
  never in a URL, body, error message or log line.
- A repository outside every active account gets no feedback: the report is skipped and the
  dispatch still succeeds.

### Required account permissions

| Account shape | Permissions / scopes |
| --- | --- |
| App password (Basic) | Repositories **Read** (`repository`) for build statuses; Pull requests **Write** (`pullrequest:write`) for comments; Webhooks **Read/Write** (`webhook`) to receive deliveries. |
| Access token (Bearer) | `read:repository:bitbucket` (or `repository`) for build statuses; `write:pullrequest:bitbucket` (or `pullrequest:write`) for comments; `read:webhook:bitbucket` for deliveries. |

A read-only credential can still clone and receive webhooks, but its status/comment writes are
rejected; the failure is logged as a warning and the webhook remains acknowledged.

## API client

`bitbucket-api.client.ts` is a pure client over `https://api.bitbucket.org/2.0`:

- `listWorkspaces`, `listRepositories`, `listBranches`, `listTags` — one bounded
  page per call (`limit` clamped to 1..100), `nextPage` for the next call;
- `listChangedFiles` — a bounded, auto-paged `diffstat` walk (`maxPages`,
  `maxItems`) used for watch-path gating;
- every request has an abort timeout (10 s by default) and maps HTTP
  unauthorized/not-found/rate/transport failures to a typed `BitbucketApiError`;
- a `next` link is only followed when it stays on the configured API origin, so
  a hostile payload cannot redirect the stored credential;
- the credential is only in the `Authorization` header, never in a URL, error
  message or log line.

`bitbucketCloneCoordinates` / `bitbucketCloneUrl` map a repository URL to the
canonical `https://bitbucket.org/<workspace>/<repo>.git` clone URL, and
`bitbucketGitUsername` maps the credential shape to the username git must use.

## Persistence

`packages/nest/schema/src/global/fleet/bitbucket-provider.ts` defines:

- `bitbucket_apps` — workspace accounts (encrypted token/secret);
- `bitbucket_webhook_events` — the durable delivery ledger with a unique
  `delivery_id`, keyed to the account.

The SQL migration is
`packages/nest/schema/migrations/global/20261205160000_0078_bitbucket_provider/`.
It is intentionally separate from the GitHub/GitLab ledgers: idempotency
namespaces must not be mixed across providers.

## Limitations

1. **Preview feedback is best effort.** A status or comment failure is logged as a warning and is
   not retried; there is no outbox. The preview itself is unaffected and the PR may be missing the
   latest note until the next delivery or a manual retry.
2. **Feedback needs a write-capable credential.** Build statuses need the repository scope and PR
   comments need pull-request write; a clone-only app password or token gets 401/403 on both. The
   failures are logged, not surfaced as a webhook error.
3. **No build status on teardown.** Closing or merging edits the note only; a deleted preview has
   no URL to attach, and the head commit is no longer the deployable state.
4. **Only the first three comment pages are scanned.** A pull request with more than 300 comments
   before the bot's marker can get a second marker comment; the later event still edits the first
   marker it finds.
5. **Bitbucket Cloud only.** The reporter's account model and API base are `bitbucket.org` /
   `api.bitbucket.org`; Bitbucket Server/Data Center repositories are not claimed by this provider.
6. **Fork previews remain unsupported.** The feedback path follows the same PR gate: no fork
   preview is built, so there is nothing to report.

## Tests

The provider specs cover the requested acceptance surface:

- `bitbucket-api.client.spec.ts` — fake Bitbucket API, Basic/Bearer headers,
  pagination, origin validation, timeout, clone mapping;
- `bitbucket.webhooks.controller.spec.ts` — signature mismatch/missing/another
  secret, fail-closed account config, workspace binding, push relay, PR dispatch,
  draft/fork/label/marker gates, durable replay (same derived id even when
  `X-Request-UUID` changes);
- `bitbucket-webhook-dispatch.service.spec.ts` — PR create/update, quota refusal,
  deploy failure, post-deploy quota refusal teardown, close/merge cleanup, the
  keep-on-close policy, feedback calls and reporter-failure isolation;
- `bitbucket-preview-reporter.service.spec.ts` — comment create/update, build-status
  payloads (including `refname`/URL fallback), path/sha encoding, Basic vs Bearer auth,
  401/404/500, timeout, `removed` and no-account behaviour;
- `bitbucket-webhook-gates.spec.ts` — label/draft/fork/repository gates;
- `bitbucket-apps.repository.spec.ts` and
  `bitbucket-account.controller.spec.ts` — account model, status mapping,
  workspace uniqueness and CRUD rules;
- runtime `bitbucket-credentials.service.spec.ts` — workspace matching and
  credential mapping (app password username vs `x-token-auth`);
- runtime `bitbucket-source-provider.service.spec.ts` — private probe with the
  credential, public probe, PR ref;
- runtime `bitbucket-push-trigger.source.spec.ts` — tracked branch, watch paths,
  auto-deploy toggle, environment triggers, tags/deleted branches and
  multi-change dedupe.

Run the targeted suites from the owner workspaces:

```bash
cd apps/api/tier/fleet
bun x vitest run src/modules/providers/code/bitbucket

cd apps/api/tier/runtime
bun x vitest run src/modules/providers/code/bitbucket \
  src/modules/deployment/triggers/bitbucket-push-trigger.source.spec.ts
```

The final registration steps are in [`BITBUCKET-WIRING.md`](../../BITBUCKET-WIRING.md).
