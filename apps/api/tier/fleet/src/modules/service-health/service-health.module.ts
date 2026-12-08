import { createModuleContext, EffectHost } from '@deployer/nest-effect'
import type { EffectHostShape } from '@deployer/nest-effect'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'

import { StatusCheckTargets } from '@/modules/status-checks/services/status-check-targets.service'

import { ServiceHealthRepository } from './repositories/service-health.repository'
import { ServiceHealthEventPort } from './service-health.ports'
import { ServiceHealthProbe } from './services/service-health-probe.service'
import { ServiceHealthScheduler } from './services/service-health-scheduler'
import { ServiceHealthTargets } from './services/service-health-targets.service'
import { ServiceHealthService } from './services/service-health.service'

/**
 * Service health probes.
 *
 * ── OWNERSHIP (decided) ─────────────────────────────────────────────────────
 * The probe owner is the fleet service. `health_checks`, `service_health_configs` and
 * `health_check_jobs` are registered to owner `fleet` in the schema ownership registry
 * because `apps/api/tier/health` cannot resolve `@deployer/nest-schema/drizzle-orm` and
 * package.json edits are out of scope; fleet already has the database, drizzle, the
 * leader-lease scheduler, the SSRF primitives and public-route resolution.
 *
 * ── PROBE SEMANTICS (decided) ───────────────────────────────────────────────
 * The declared `services.health_check_*` fields describe a CONTAINER-LOCAL Docker
 * healthcheck. The control plane is not inside the container, so it cannot execute the
 * declaration literally. This runner probes the declared HTTP method/path/expected
 * status/expected text over the service's reachable public target:
 *   (a) a public DNS `healthCheckHost` when configured, otherwise
 *   (b) the verified public custom-domain route already resolved by
 *       `StatusCheckTargets` (the declared path is appended to the route's base path).
 * It never probes loopback/private addresses (the SSRF guard refuses them), never
 * executes a shell command, and never stores a response body. A service with
 * `healthCheckCommand` set, a disabled config row, or no reachable public target is
 * skipped for that sweep and gets no fabricated row.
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
 * record and applies its 15-minute cooldown. Fleet does not import NotificationsModule
 * or dispatch directly. Events are emitted only when the service's config row has
 * `alertOnFailure` true (the row is created with default true when absent; an existing
 * row's alert fields are never overwritten). The envelope is
 * `{ eventId, aggregateType: 'service', aggregateId: serviceId,
 * eventType: 'service.down'|'service.up', version: '1', occurredAt,
 * payload: { serviceId, projectId, service, status, checkedAt, httpStatus, latencyMs } }`
 * and never includes a response body, webhook URL or secret.
 *
 * ── WHY `StatusCheckTargets` IS PROVIDED HERE, NOT IMPORTED AS A MODULE ─────
 * `StatusChecksModule` would instantiate a second status scheduler. This module needs
 * only the resolver class, over the `PlatformRoutesSource` that
 * `CorePlatformIngressModule` (global) exports.
 */
export class ServiceHealthModule extends createModuleContext({
    imports: [CorePlatformIngressModule],
    providers: [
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
