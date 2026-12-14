import { createModuleContext, EffectHost } from '@deployer/nest-effect'
import type { EffectHostShape } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'
import { PlatformRoutesSource } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'

import { ServiceHealthRepository } from './repositories/service-health.repository'
import { ServiceHealthEventPort } from './service-health.ports'
import { ServiceHealthService } from './services/service-health/service-health.service'
import { ServiceHealthNodeProbe } from './services/service-health-node-probe.service'
import { ServiceHealthProbe } from './services/service-health-probe/service-health-probe.service'
import { ServiceHealthScheduler } from './services/service-health-scheduler/service-health-scheduler'
import { ServiceHealthTargets } from './services/service-health-targets.service'
import { StatusCheckTargets } from './status-check-targets/status-check-targets.service'

import type { Context } from 'effect'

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
 * `service.down`/`service.up`, calls `planAlertRuleChannels` with the
 * `service_health_configs` row, opens/resolves the existing `notification_incidents`
 * record and applies its 15-minute cooldown. This module does not import NotificationsModule
 * or dispatch directly. Events are emitted only when the service's config row has
 * `alertOnFailure` true (the row is created with default true when absent; an existing
 * row's alert fields are never overwritten). The envelope is
 * `{ eventId, aggregateType: 'service', aggregateId: serviceId,
 * eventType: 'service.down'|'service.up', version: '1', occurredAt,
 * payload: { serviceId, projectId, service, status, checkedAt, httpStatus, latencyMs } }`
 * and never includes a response body, webhook URL or secret.
 *
 * ── WHY `StatusCheckTargets` AND `PlatformRoutesSource` ARE PROVIDED HERE ───
 * `StatusChecksModule` would instantiate a second status scheduler, and
 * `CorePlatformIngressModule` would pull the mesh-agent supervision (and its Docker
 * dependency) into this app for one read-only route source. This module needs only
 * the resolver class, over the same `PlatformRoutesSource` the ingress publishes.
 */
export class ServiceHealthProbeModule extends createModuleContext({
    providers: [
        {
            provide: PlatformRoutesSource,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new PlatformRoutesSource.live(database),
            inject: [DatabasePort],
        },
        {
            provide: ServiceHealthRepository,
            useClass: ServiceHealthRepository.live,
        },
        // The published-route resolver, without the status checker's scheduler.
        {
            provide: StatusCheckTargets,
            useClass: StatusCheckTargets.live,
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
        {
            provide: ServiceHealthScheduler,
            useFactory: (host: EffectHostShape) =>
                new ServiceHealthScheduler.live(host),
            inject: [EffectHost],
        },
    ],
    exports: [ServiceHealthService],
}) {}
