import { createModuleContext, EffectHost } from '@deployer/nest-effect'
import type { EffectHostShape } from '@deployer/nest-effect'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'

import { StatusChecksController } from './controllers/status-checks.controller'
import { StatusCheckRepository } from './repositories/status-check.repository'
import { StatusCheckProbe } from './services/status-check-probe/status-check-probe.service'
import { StatusCheckScheduler } from './services/status-check-scheduler/status-check-scheduler'
import { StatusCheckTargets } from './services/status-check-targets.service'
import { StatusChecksService } from './services/status-checks/status-checks.service'

/**
 * Synthetic status checks.
 *
 * The module owns the switch and the bounded sample history, resolves probe targets from
 * the platform's own published routes, probes over HTTPS (status, latency, peer
 * certificate), and exposes the operator view to the BFF. A scheduler on the app's
 * `EffectHost` runs one sweep every five minutes under the fleet-wide advisory lease, so
 * replicas cannot double-probe; the controller's refresh only ACCEPTS a sweep, because a
 * full one can outlive any HTTP deadline and the same single-flight gate owns it.
 *
 * `CorePlatformIngressModule` is imported for `PlatformRoutesSource`: the checker must
 * read the routes the ingress actually publishes, not a second opinion assembled from
 * project tables it does not own.
 */
export class StatusChecksModule extends createModuleContext({
    imports: [CorePlatformIngressModule],
    controllers: [StatusChecksController],
    providers: [
        {
            provide: StatusCheckRepository,
            useClass: StatusCheckRepository.live,
        },
        {
            provide: StatusCheckTargets,
            useClass: StatusCheckTargets.live,
        },
        {
            provide: StatusCheckProbe,
            useClass: StatusCheckProbe.live,
        },
        {
            provide: StatusChecksService,
            useClass: StatusChecksService.live,
        },
        {
            provide: StatusCheckScheduler,
            useFactory: (host: EffectHostShape) =>
                new StatusCheckScheduler.live(host),
            inject: [EffectHost],
        },
    ],
    exports: [StatusChecksService],
}) {}
