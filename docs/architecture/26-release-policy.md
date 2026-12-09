# Release policy and trigger state

A release policy answers **when** a service ships, beside the source's **what**.
The browser used to hold it (`apps/dashboard/src/domains/source/rules.ts`); the
server now owns the same shape end to end.

## One shape, four readers

`packages/contracts/project/modules/manifest/release-policy.ts` is the schema.

| Reader                              | Uses it as                                                           |
| ----------------------------------- | -------------------------------------------------------------------- |
| `manifestServiceSchema.release`     | the `release:` block of `deployer.yaml` (secrets redacted)           |
| `manifest.releasePolicy.read/write` | the wizard's server read/write, version-guarded                      |
| `service_release_policies`          | the stored document, one row per service                             |
| the runtime                         | the mirrored `builder_config.preDeployCommand` / `postDeployCommand` |

A save is a full replace. `expectedVersion` is the version the editor read; a
mismatch is a conflict, never last-write-wins. The view replaces a webhook
`secret` with `secretSet`, so a screen can show "configured" without reading it
back.

### Hook scripts are mirrored, not duplicated

The execution workflow reads `builder_config.preDeployCommand` and
`postDeployCommand` (`deployment-execution-workflow.service.ts`). Before this
change nothing wrote them. The release policy is now their writer: the save path
copies `scripts.before` → `preDeployCommand` and `scripts.after` →
`postDeployCommand` in the same transaction as the policy row. The runtime reads
one model; the policy is its author.

### Tag and release patterns

The same save mirrors `tagPattern` / `releasePattern` into the service's
provider config, because the webhook trigger sources run in the runtime and
never see the policy row. An empty pattern means every tag.

## Triggers

- **Tag** — GitLab `Tag Push Hook` (`tag_push`) and a push whose ref is
  `refs/tags/…` are no longer dropped. The tag is the checkout ref; the commit
  sha is carried when the payload has one.
- **Release** — one source owns GitHub `release` and GitLab `release` hooks.
  Only a publication (`published`/`released`/`create`) matches; a draft, edit or
  delete is a normal no-match. `tagPattern` gates the tag and `releasePattern`
  the release name.- **Schedule** — a `schedule` rule carries
  `{ kind: 'deploy', cron, timezone, catchUp }`. This is a deployment schedule,
  not `service_schedules` (which runs one-shot workloads in a container).
- **Trigger state** — `deploymentTriggerStateSchema` records the last match
  (`lastMatchedAt`, `lastMatchedRef`, `lastDeploymentId`, `lastOutcome`). The
  rule evaluator writes it on a match; the deployment-rules contract exposes it
  read-only.

## Config-repo publish

`apply` reads a commit and never creates one. The explicit publish path is:

1. `configRepo.publishPreview` — validate each file against the repository
   layout, compose the documents, hash the path+content set, report blockers
   (dirty tree, no remote, invalid document). No effects.
2. `configRepo.publish` — refuse a different `previewHash` or a moved
   `baseCommit`, write the files, commit, and push.
    - `push` commits on the current branch and pushes it.
    - `pull-request` creates `config/publish-<hash>`, commits, pushes, switches
      back, and returns the provider's compare URL. No API token is stored, so
      the URL is derived from the remote; a host with no known compare shape
      returns `null` rather than a fabricated PR number.

Migration `0111_release_policy` creates `service_release_policies` and adds
`release_pattern`, `schedule` and `trigger_state` to `github_deployment_rules`.
