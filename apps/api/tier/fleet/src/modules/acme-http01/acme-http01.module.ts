import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'

import { AcmeHttp01ChallengeController } from './acme-http01.challenge.controller'
import { Http01ChallengeHandlerLive } from './acme-http01.handler'
import { Http01ChallengeHandlerPort } from './acme-http01.ports'
import { AcmeHttp01Repository } from './acme-http01.repository'
import { AcmeHttp01Service } from './acme-http01.service'
import { AcmeHttp01Controller } from './controllers/acme-http01.controller'

/**
 * Fleet ACME HTTP-01 solver module (H09 feature 4).
 *
 * Controllers: the authenticated operator order API and the public
 * `/.well-known/acme-challenge/<token>` handler route. Suppliers: the Drizzle
 * repository, the live handler and the solver service. The optional
 * reachability probe port is intentionally not bound here; operators can bind
 * a real edge probe via DI or set runtime reachabilityProbe `'required'`.
 *
 * Register this module once from the fleet app module (snippet in
 * H09-integration.md); no existing module/barrel is edited here.
 */
export class AcmeHttp01Module extends createModuleContext(
    {
        imports: [CorePlatformIngressModule],
        controllers: [AcmeHttp01Controller, AcmeHttp01ChallengeController],
        providers: [
            {
                provide: AcmeHttp01Repository,
                useClass: AcmeHttp01Repository.live,
            },
            {
                provide: Http01ChallengeHandlerPort,
                useClass: Http01ChallengeHandlerLive,
            },
            {
                provide: AcmeHttp01Service,
                useFactory: () => new AcmeHttp01Service.live(),
            },
        ],
        exports: [AcmeHttp01Service, Http01ChallengeHandlerPort],
    },
    AcmeHttp01Repository,
    AcmeHttp01Service,
    Http01ChallengeHandlerPort,
    DatabasePort
) {}
