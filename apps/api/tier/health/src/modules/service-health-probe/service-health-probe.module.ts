import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { HealthWorkerTasksController } from './controllers/health-worker-tasks.controller'
import { ServiceHealthRepository } from './repositories/service-health.repository'
import { ServiceHealthEventPort } from './service-health.ports'
import { ServiceHealthService } from './services/service-health/service-health.service'
import { ServiceHealthNodeProbe } from './services/service-health-node-probe.service'
import { ServiceHealthProbe } from './services/service-health-probe/service-health-probe.service'
import { ServiceHealthTargets } from './services/service-health-targets.service'
import { StatusCheckTargets } from './status-check-targets/status-check-targets.service'

/**
 * Service health probes.
 *
 * ── OWNERSHIP (decided) ─────────────────────────────────────────────────────
 * The probe owner is the health service. `health_checks`, `service_health_configs` and
 * `health_check_jobs` are registered to owner `health` in the schema ownership registry,
 * and health has the database, drizzle, the leader-lease scheduler, the SSRF primitives
 * and public-route resolution this module needs.
 *
 * ── PROBE SEMANTICS (decided) ───────────────────────────────────────────────
 * The declared `services.health_check_*` fields describe a CONTAINER-LOCAL Docker
 * healthcheck. The probe now runs in the lane the declaration can actually use:
 *   (a) a public DNS `healthCheckHost` or the verified public custom-domain route
 *       already resolved by `StatusCheckTargets` gets the existing HTTP probe;
 *   (b) a private service (the `127.0.0.1` default, a private address or a compose
 *       name) is probed by the node-agent where the service runs: Docker's own
 *       healthcheck, the declared `healthCheckCommand`, or a container-local HTTP
 *       request to the declared port/path;
 *   (c) a service with no container and no public target is skipped and gets no
 *       fabricated row.
 * The public lane still never probes loopback/private addresses through the SSRF
 * guard and never stores a response body. The private lane never returns command
 * output: the agent answers a verdict, a latency and an exit status.
 *
 * ── THE JOB ROW (decided) ───────────────────────────────────────────────────
 * `health_check_jobs` is a durable sweep ledger, not a cron engine. One row named
 * `service-health-sweep` is auto-created when absent and stores: `cronExpression`
 * `* * * * *` (documents the one-minute cadence), `batchSize` (probe concurrency,
 * default 10, clamped 1..10), `timeout` (whole-sweep budget in seconds, default 300),
 * `lastRun`, `nextRun` and `runCount`. The leader-leased in-process scheduler drives the
 * cadence (no cron-parser dependency); the row is read for enabled/batchSize/timeout
 * and written on every non-disabled sweep.
 *
 * ── ALERTS (decided) ────────────────────────────────────────────────────────
 * Alerts are outbox domain events on TRANSITIONS only. The first unhealthy observation
 * counts as a failure transition; recovery is only `service.up` after an observed
 * unhealthy row. The identity service's existing notification dispatcher consumes
 * `service.down`/`service.up`, calls `planAlertRuleChannels` with the event's
 * `alertConfig` (the `service_health_configs` alert columns, read here), opens/resolves
 * the existing `notification_incidents` record and applies its 15-minute cooldown. This
 * module does not import NotificationsModule or dispatch directly. Events are emitted
 * only when the service's config row has `alertOnFailure` true (the row is created with
 * default true when absent; an existing row's alert fields are never overwritten). The
 * envelope is
 * `{ eventId, aggregateType: 'service', aggregateId: serviceId,
 * eventType: 'service.down'|'service.up', version: '1', occurredAt,
 * payload: { serviceId, projectId, service, status, checkedAt, httpStatus, latencyMs,
 * alertConfig: { alertOnFailure, alertWebhookUrl, alertEmail } } }`
 * and never includes a response body or a secret beyond those three alert columns.
 *
 * ── WHY `StatusCheckTargets` IS PROVIDED HERE ──────────────────────────────
 * `StatusChecksModule` would instantiate a second status scheduler. This module needs
 * only the resolver class, which reads verified domain mappings from project and the
 * container-service map from runtime through its peer client.
 */
export class ServiceHealthProbeModule extends createModuleContext({
    controllers: [HealthWorkerTasksController],
    providers: [
        {
            provide: ServiceHealthRepository,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new ServiceHealthRepository.live(
                    new PeerReads(services, secrets, 'svc-health')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        // The published-route resolver, without the status checker's scheduler.
        {
            provide: StatusCheckTargets,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new StatusCheckTargets.live(
                    new PeerReads(services, secrets, 'svc-health')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: ServiceHealthTargets,
            useClass: ServiceHealthTargets.live,
        },
        {
            provide: ServiceHealthProbe,
            useClass: ServiceHealthProbe.live,
        },
        {
            provide: ServiceHealthNodeProbe,
            useClass: ServiceHealthNodeProbe.live,
        },
        {
            provide: ServiceHealthService,
            useClass: ServiceHealthService.live,
        },
        // The transactional outbox, reached through the port the service declares.
        {
            provide: ServiceHealthEventPort,
            useExisting: LocalEventOutboxDispatcherService,
        },
    ],
    exports: [ServiceHealthService],
}, DatabasePort) {}
