# DEPLOY-079

Status: done
Files:
- apps/api/tier/runtime/src/modules/deployment/events/service-deletion.consumer.ts — `service.deleted` / `project.deleted` consumer; maps the envelope to a teardown scope, ignores every other topic
- apps/api/tier/runtime/src/modules/deployment/services/service-teardown.service.ts — idempotent teardown: swarm services + containers by `deployer.service_id`/`deployer.project_id` label, Traefik route rows, optional volumes
- apps/api/tier/runtime/src/modules/deployment/events/service-deletion.consumer.spec.ts — drives the registered handler twice over a mutating fake engine
- apps/api/tier/runtime/src/modules/deployment/deployment.module.ts — provides the teardown service and registers the consumer at module construction (before the outbox dispatcher starts)
- apps/api/shared/src/core/modules/traefik/repositories/traefik.repository.ts — `deleteServiceConfigsByServiceId` (children cascade), returns the ids it actually removed
- packages/docker/src/engine/networking/volumes.ts — `VolumesShape.remove`, tolerating `DockerNotFound`
Behaviour:
- Deleting a service (or a project) now tears down the workloads the row produced: every swarm service and container labelled with the entity id (all environments, so previews go too), the Traefik config/route rows, and — only when the event asks — the mounted volumes plus the stable `deployer-storage-<serviceId>` volume.
- The teardown is driven by the durable outbox (`EventConsumerRegistry`, per-consumer cursors, 8 retries then dead-letter), not by the HTTP request, so a crash mid-delete is retried rather than lost.
- Idempotent: resources are found by label at call time, an absent service/container/volume is not an error, and a redelivery removes nothing (the spec asserts one removal across two deliveries).
- Volumes default to KEEP; deletion of customer data requires `volumes: 'delete'` on the event.
Verification:
- `apps/api/tier/runtime/src/modules/deployment/events/service-deletion.consumer.spec.ts` — "removes the workloads and routes once, and a redelivery is a no-op", "keeps volumes by default", "deletes the mounted and stable volumes when the event asks for it", "ignores every other topic on the bus".
- Integrator gate: `cd apps/api/tier/runtime && bun check --no-script` (owner workspace) plus `cd packages/docker && bun check --no-script` for the new `volumes.remove`.
Remaining:
- The project side does not set `volumes: 'delete'` yet, so a delete always keeps volumes today (safe default); wiring the confirmation-screen choice into the payload is a one-field change on the PROJ side.
- DNS records are NET-041's; only the Traefik route rows are removed here (the ingress polls the rows, so no file push is needed).
- A deployment still running for the deleted service at delete time can recreate a workload after the sweep (deployment rows cascade; the queue worker is not cancelled here). Out of scope for this item.
- No validation command was run (wave rule: no build/test/lint). Everything above is unverified by a compiler until the integrator runs the gate.
