import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { StatusChecksController } from './controllers/status-checks.controller'
import { StatusCheckRepository } from './repositories/status-check.repository'
import { StatusCheckProbe } from './services/status-check-probe/status-check-probe.service'
import { StatusCheckTargets } from './services/status-check-targets.service'
import { StatusChecksService } from './services/status-checks/status-checks.service'

/**
 * Synthetic status checks.
 *
 * The module owns the switch and the bounded sample history, resolves probe targets from
 * the platform's own published routes, probes over HTTPS (status, latency, peer
 * certificate), and exposes the operator view to the BFF. The one-shot
 * `status-checks-sweep` worker task runs the sweep under the fleet-wide advisory
 * lease, so replicas cannot double-probe; the API registers no scheduler. The
 * controller's refresh still accepts a sweep via `StatusChecksService.refresh` on
 * the `EffectHost` request path, because a full sweep can outlive any HTTP deadline
 * and the same single-flight gate owns it.
 */
export class StatusChecksModule extends createModuleContext({
    controllers: [StatusChecksController],
    providers: [
        {
            provide: StatusCheckRepository,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new StatusCheckRepository.live(
                    new PeerReads(services, secrets, 'svc-fleet')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: StatusCheckTargets,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new StatusCheckTargets.live(
                    new PeerReads(services, secrets, 'svc-fleet')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: StatusCheckProbe,
            useClass: StatusCheckProbe.live,
        },
        {
            provide: StatusChecksService,
            useClass: StatusChecksService.live,
        },
    ],
    exports: [
        StatusChecksService,
        StatusCheckRepository,
        StatusCheckTargets,
        StatusCheckProbe,
    ],
}) {}
