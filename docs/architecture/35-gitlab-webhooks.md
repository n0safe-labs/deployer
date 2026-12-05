# GitLab signed webhooks and merge-request previews

> **Status:** implemented on `rewrite-v3`.
> **Scope:** fleet's GitLab webhook endpoint, the runtime push trigger source it feeds, and the
> merge-request preview lifecycle. This page is the setup and behaviour reference; the code is
> `apps/api/tier/fleet/src/modules/providers/code/gitlab/` and
> `apps/api/tier/runtime/src/modules/deployment/triggers/gitlab-push-trigger.source.ts`.

## What exists

| Piece                                       | Where                                                                 |
| ------------------------------------------- | --------------------------------------------------------------------- |
| `POST /webhooks/gitlab`                     | `gitlab.webhooks.controller.ts`                                       |
| Token verification + idempotency guard      | `providers/middleware/gitlab-webhook-auth.middleware.ts`              |
| Durable delivery ledger                     | `gitlab_webhook_events` (unique `delivery_id`)                        |
| Push → deployment                           | fleet relays to the runtime; `GitlabPushTriggerSource` applies policy |
| Merge request preview → deployment/teardown | `gitlab-webhook-dispatch.service.ts` reuses the preview stack         |
| MR preview feedback (commit status + note)  | `gitlab-preview-reporter.service.ts`                                  |
| Account secret/status                       | `gitlab_apps.webhook_secret` + `/gitlab/apps` contracts               |
| UI status                                   | Settings → Integrations → GitLab detail panel                         |

## Setup

1. Add the GitLab account under **Settings → Integrations → GitLab**:
    - **Address** — the instance root, `https://gitlab.com` or a self-hosted origin.
    - **Access token** — read access to the projects that will be deployed, plus `api` scope
      to write commit statuses and merge-request notes (without it, feedback is skipped with a
      logged warning).
    - **Webhook secret** — an arbitrary shared value. It is stored encrypted
      (`gitlab_apps.webhook_secret`) and never returned by the API.
2. The detail panel shows the **Webhook URL**
   (`<public API>/webhooks/gitlab`). It is `null` until the node has a public access point
   (System → Node Network & Reachability).
3. In each GitLab project: **Settings → Webhooks → Add new webhook**.
    - URL: the value from the detail panel.
    - Secret token: the same secret.
    - Trigger: **Push events** and **Merge request events**.
4. GitLab sends a test delivery (`Push Hook` / `Merge Request Hook`) once saved; the detail panel
   shows the last verified delivery and the newest active preview for a service under the account.

An account created before this feature has no secret; its deliveries are rejected with 401 until
a secret is set. `PATCH /gitlab/apps/{id}` accepts a new token or `null` to clear it.

The dashboard's add-account sheet stores the secret at creation, and the account detail panel
shows the webhook URL, whether a secret is configured, the last verified delivery and the newest
preview link. Rotating the secret after creation is currently API-only (the update procedure is
`gitlabAccountUpdate`; there is no edit sheet yet).

## Verification and idempotency

GitLab sends a shared secret verbatim in `X-Gitlab-Token`; there is no body HMAC. The guard:

1. Reads `x-gitlab-event` (falling back to `object_kind`/`event_type`) and normalizes
   `Push Hook` → `push`, `Merge Request Hook` → `merge_request`.
2. Compares the header with **every active account's** secret in constant time
   (both values are SHA-256 hashed and compared with `timingSafeEqual`, so length is not leaked).
   It does not exit at the first match.
3. Chooses the account whose configured URL is a prefix of the payload's `project.web_url`
   (longest match), so `gitlab.com` and a self-hosted instance can coexist.
4. Claims the delivery durably before the handler runs:
    - `x-gitlab-event-uuid` (GitLab ≥ 17.4), then
    - `idempotency-key`, then
    - a SHA-256 fingerprint of event + project + branch/MR + commit/action for older versions.
      The unique index on `gitlab_webhook_events.delivery_id` makes the first `INSERT` the claim;
      a retry conflicts and is acknowledged as `duplicate_delivery` without dispatching. This
      survives process restarts.

No secret configured, a missing header and a mismatched token all fail **closed** with 401 before
anything is claimed or deployed.

## Event coverage

### Push (`Push Hook`)

- Tags, deleted branches (all-zero `after`) and missing commits are acknowledged as skipped.
- A `[skip deploy]` / `[skip ci]` marker in `message` or the head commit skips the push in fleet.
- Everything else is relayed to the runtime trigger registry with `provider: "gitlab"`,
  `eventName: "push"`. The `gitlab-push` source resolves `project.web_url` to linked services
  (`providerConfig.sourceUrl`) and applies the same policy as GitHub pushes:
    - project branch triggers (PROJ-072),
    - the service's tracked branch,
    - `watchPaths` against the per-commit `added`/`modified`/`removed` lists,
    - environment pause, service↔environment enablement, and the saved
      `autoDeployEnabled` / `webhookEnabled` / `autoSyncEnabled` toggles.
- The deployment source is `{ sourceType: "gitlab", repositoryUrl, branch, commitSha }`; the
  runtime's GitLab checkout resolves it with the account token.

### Merge request (`Merge Request Hook`)

Actions are read from `object_attributes.action` (newer GitLab) or `object_attributes.state`
(older). `approved` / `unapproved` / `locked` are acknowledged and ignored.

| Action             | Result                                                                          |
| ------------------ | ------------------------------------------------------------------------------- |
| `open`             | Create preview (`preview-pr-<iid>`) and deploy `refs/merge-requests/<iid>/head` |
| `update`, `reopen` | Update the same preview/deployment; old container is replaced by the runtime    |
| `close`            | Clean the preview: route, DNS, runner resource and row                          |
| `merge`            | Same teardown with the merge trigger                                            |

Preview creation reuses `PreviewProvisioningService` / `PreviewEnvironmentStore`:

- admission (project preview quota) runs **before** a deployment or DNS record exists;
- the preview row records the MR URL and the deployment id, so close/merge can release exactly
  that deployment through `DeploymentTriggerGateway.teardownPreview`;
- branch, PR number and commit are stored in the preview metadata for the console.

Gates applied to open/update/reopen only (a close still tears down):

| Gate                                                                                        | Reason                  | Behaviour    |
| ------------------------------------------------------------------------------------------- | ----------------------- | ------------ |
| `[skip deploy]` / `[skip ci]` in title or description                                       | `marker:<marker>`       | skip preview |
| label `skip deploy`, `skip-deploy`, `no deploy`, `no-deploy`, `deploy:skip`, `preview:skip` | `label:<label>`         | skip preview |
| draft (boolean, `work_in_progress`, or `Draft:`/`WIP:` title)                               | `mr_draft`              | skip preview |
| fork (`source_project_id !== target_project_id`, or a deleted source)                       | `mr_fork_not_supported` | skip preview |

Fork MRs are refused on purpose: the runtime's fork provenance gate understands GitHub payloads
only, and building an untrusted fork without the project's explicit opt-in would silently bypass
that gate. This is a reported limitation, not a silent fallback.

## Preview lifecycle and teardown

- Name/URL are resolved by the same `PreviewNaming` + domain-routing logic as GitHub: one label
  under the zone's wildcard (`preview-pr-<iid>.<zone>`).
- The deployment uses the **MR head ref**, never the default branch:
  `branch: "refs/merge-requests/<iid>/head"`, `mergeRequestIid`, `commitSha`, `environment: "preview"`.
- Teardown goes through `PreviewProvisioningService.cleanupPreview` → `DeploymentTriggerGateway.teardownPreview`
  (the deployment recorded on the preview row) + `PreviewEnvironmentStore.deactivateByFullDomain`.
  If no preview row was ever written (no domain mapping, or admission refused), there is nothing
  for teardown to release; no orphan container was created because admission/deploy ordering
  prevents it.

## Merge-request feedback

`GitlabPreviewReporter` mirrors `GithubPreviewReporter` with gitlab.com's REST API
(`<account URL>/api/v4`), authenticated by the account's stored token in the `PRIVATE-TOKEN`
header. The dispatcher calls it after it has an answer, and recovers every failure with a warning:
GitLab feedback never fails the preview deployment or the webhook acknowledgement.

| Dispatch outcome                        | Commit status on the MR head | MR note                                   |
| --------------------------------------- | ---------------------------- | ----------------------------------------- |
| preview created / updated / reopened    | `success`                    | preview URL, commit and result            |
| deployment could not be started         | `failed`                     | failed result, no URL                     |
| preview queue refused after admission   | `failed`                     | failed result, no URL                     |
| close / merge (cleanup applies)         | none                         | the same note edited to “Preview removed” |

- **One note, edited in place.** The note carries the `<!-- deployer-preview -->` marker. The
  reporter reads the newest 100 notes on the MR and updates the first marked one; otherwise it
  creates a note. A new comment is never added on every push.
- **Commit status shape.** `state` is `pending` / `success` / `failed`, `name` is
  `deployer/preview`, `description` is the one-line result, and `target_url` is the preview URL
  (an `https://` scheme is added to a scheme-less preview host).
- **Account and URL.** The active account whose configured URL is the longest prefix of the
  project's web URL supplies the API base and token. The project path is taken relative to the
  account root, decoded and then percent-encoded as one API path segment
  (`group/subgroup/app` → `group%2Fsubgroup%2Fapp`); the iid is encoded too.
- **Bounds and secrecy.** Every request has a 10-second abort timeout. The token appears only in
  the `PRIVATE-TOKEN` header; error messages carry the HTTP status, never the token or the
  response body.
- **Best effort.** A 401/404/500 or an unreachable instance is logged as a warning on the
  fleet side (with no token) and the webhook still answers `received: true`.

## Limitations (reported honestly)

1. **Single-service previews.** GitLab MRs do not use the GitHub preview-RUN plan
   (`buildPreviewRunPlan` / `deployPreviewRun`). The whole-dependency-graph preview path is
   GitHub-specific; a GitLab MR deploys the linked service(s) individually at the MR ref. A
   multi-service graph preview is not built for GitLab today.
2. **No fork previews.** See the fork gate above. There is no project opt-in for GitLab forks.
3. **MR feedback is best effort.** A status/note failure is a fleet warning, never a webhook
   failure. A token without `api` scope, a self-hosted instance that blocks the API, or a 5xx all
   leave the preview running and the MR without fresh feedback.
4. **`success` means the preview was queued, not that it is serving.** The dispatch returns once
   the deployment is triggered and the preview row is admitted; readiness is tracked in the
   console and lifecycle events, not by GitLab's status.
5. **Skipped previews are silent.** Marker/label/draft/fork gates run before dispatch, and a
   quota refusal returns before a deployment exists, so those outcomes post no status or note.
   A close/merge whose cleanup policy keeps the preview also leaves the note unchanged.
6. **One note/status per merge request, even with several linked services.** Every linked service
   dispatches and reports; the reporter edits the same marked note and posts the same
   `deployer/preview` status name, so the last service wins. GitHub reports only the first linked
   service; GitLab does not deduplicate that yet.
7. **The note lookup reads one page.** The reporter scans the newest 100 notes (`per_page=100`);
   on an unusually long MR thread an older Deployer note would be missed and a second note
   created. Normal preview threads are far below that bound.
8. **`github_deployment_rules` are GitHub-only.** GitLab pushes use branch triggers, watch paths
   and the environment/service toggles; the per-project rule table is not evaluated for GitLab.
9. **Branch previews from `providerConfig.previewBranches` are GitHub-only.** A GitLab push to a
   preview-pattern branch goes through the normal push path (deploy or skip), not branch-preview
   provisioning.
10. **Older GitLab deliveries without `X-Gitlab-Event-UUID`** are deduplicated by a fingerprint.
    Two genuinely different deliveries with the same project/branch/commit/action are the same
    event by definition and collapse; an update that only changes labels may therefore not
    redeploy the same commit.
11. **One preview name per merge request iid.** `PreviewNaming` uses `pr-<iid>` for every linked
    service, so a monorepo with several services linked to one repository maps them to the same
    preview host. GitHub has the same shape today; per-service naming is a preview-policy change,
    not a GitLab one.
12. **GitLab's token is a shared secret, not a body signature.** Anyone who can read the secret can
    forge a payload; HTTPS and secret rotation are the controls. There is no HMAC binding the body.

## Tests

- `gitlab.webhooks.controller.spec.ts` — token mismatch/missing/fail-closed, push relay, MR
  open/update/reopen/close/merge, fork/draft/label/marker gates, replay, BAD_REQUEST.
- `gitlab-webhook-dispatch.service.spec.ts` — preview create/update, MR ref, teardown on
  close/merge, quota refusal, deploy failure, post-deploy admission refusal, feedback calls and
  a reporter failure that does not fail the dispatch.
- `gitlab-preview-reporter.service.spec.ts` — note create/update by marker, project-path/iid
  encoding, pending/success/failed status payloads, token header, 401/404/500 and timeout
  propagation without token leakage, close/merge note, no-account skip.
- `gitlab-webhook-gates.spec.ts` — label/draft/fork/action normalization in isolation.
- `gitlab-push-trigger.source.spec.ts` (runtime) — tracked branch, watch paths, auto-deploy
  toggle, branch trigger → preview, tag/deleted/unlinked no-ops, commit provenance.
- `gitlab-apps.repository.spec.ts` — account secret candidates, project-URL account match and
  atomic claim.

## Related

- `docs/architecture/26-deployment-execution.md` — the trigger registry and runtime execution.
- `docs/architecture/preview-mode.md` — preview policy and naming, independent of the provider.
