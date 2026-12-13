import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { BitbucketIntegrationsClientsPort } from './bitbucket-integrations.clients.port'
import { BitbucketIntegrationsController } from './controllers/bitbucket-integrations.controller'
import { BitbucketIntegrationsService } from './services/bitbucket-integrations.service'

/**
 * Bitbucket Cloud accounts and repository browsing.
 *
 * The clients are NOT declared here: they come from the `@Global()`
 * `ServiceClientModule`; the port is bound to the one registry with `useExisting`,
 * like every other screen.
 */
export class BitbucketIntegrationsModule extends createModuleContext({
    controllers: [BitbucketIntegrationsController],
    providers: [
        {
            provide: BitbucketIntegrationsClientsPort,
            useExisting: ServiceClientRegistry,
        },
        {
            provide: BitbucketIntegrationsService,
            useClass: BitbucketIntegrationsService.live,
        },
    ],
}) {}
