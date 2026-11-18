# DEPLOY-052
Status: done

Files:
- apps/api/tier/runtime/src/modules/deployment/services/image-garbage-collection.policy.ts — pure keep-set / prune-set decision (limit, pins, digest identity, engine tags with no row)
- apps/api/tier/runtime/src/modules/deployment/services/image-garbage-collection.policy.spec.ts — keep-set specs (50-deploy bound, in-flight, rollback target, shared tag, digest refs)
- apps/api/tier/runtime/src/modules/deployment/services/image-garbage-collection.service.ts — scheduled sweep: removes non-kept images, stamps `imagePrunedAt`, prunes dangling with a report
- apps/api/tier/runtime/src/modules/deployment/services/image-garbage-collection.service.spec.ts — removal, marking, cache-tag and running-container guards
- apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts — `findRollbackTargetDeploymentIds`, `markImagePruned`, `releaseManifest` added to retention candidates
- apps/api/tier/runtime/src/modules/deployment/deployment.module.ts — GC service + 6-hour schedule provider
- apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts — rollback refuses a manifest marked pruned, with the prune date
- apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.ts — rollback replay and self-replay refuse a pruned manifest
- apps/api/tier/runtime/src/modules/deployment/builders/deployment-artifact-builder.service.ts — extracted `createImageRepository`; tag strings unchanged
- packages/nest/schema/src/global/project/deployment.ts — `maxImages` on the `deployment_retention` jsonb type (default stays in the policy, so no migration)
- packages/contracts/entities/src/entities/service/service.schema.ts — `maxImages` in the service and effective-config schemas
- packages/contracts/project/modules/service/schemas.ts — `maxImages` on the project service schema
- apps/api/tier/project/src/modules/service/services/service-effective-config.ts — `maxImages` inheritance down the sub-service chain

Behaviour:
- A sweep every 6 h keeps, per service: every image of a non-terminal deployment, every image of a deployment an operator rolled back to, and the newest N distinct successful images (`deploymentRetention.maxImages`, default 5; `autoCleanup: false` opts out). Everything else is removed, tag **and** `repo@sha256:…` reference.
- Image identity is the recorded digest when the release manifest has one, so a rollback row and its target count once and never untag each other.
- Tagged images whose deployment rows were deleted by row retention are found through `deployer/<service>` on the engine and pruned unless `:cache`, held by a running container, or the container list could not be read.
- Dangling prune runs once per sweep and the report carries `removedImages`, `keptImages`, `prunedDeployments` and `{deleted, reclaimedBytes}`.
- A rollback/replay to a pruned deployment now fails with "image was pruned by image garbage collection on <date>; deploy again" instead of queueing an attempt that cannot start.

Verification:
- `apps/api/tier/runtime/src/modules/deployment/services/image-garbage-collection.policy.spec.ts` — `computeImageGcPlan`, `imageRetentionLimit`, `manifestArtifactImage`; `image-garbage-collection.service.spec.ts` — `ImageGarbageCollectionService`.
- Integrator: `cd apps/api/tier/runtime && bun check --no-script`, plus the dependents touched: `@deployer/nest-schema`, `@deployer/contracts-entities`, `@deployer/project-contracts`, `@deployer/svc-project`.

Remaining:
- No settings control for `maxImages` (the web maintenance list is a fixed field set); the value is settable through the service update contract.
- The sweep sees the local engine only (remote build nodes are DEPLOY-053), and `cleanupSchedule` stays inert because the schedule is a fixed interval.
- `deployment.service.ts` and `deployment-execution-workflow.service.ts` are being edited by another workstream concurrently; the DEPLOY-052 guards are present at `deployment.service.ts:2493` and `deployment-execution-workflow.service.ts:465,884`.
