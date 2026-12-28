import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'

import {
    PlatformSecret,
    type PlatformSecretShape,
} from '../modules/auth/orpc/secrets'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '../../server/service-client/service-client'

import { identityCatalogueFetcher } from './identity-catalogue-fetcher'
import { RoleCatalogueRefresher } from './role-catalogue-refresher'
import { RemotePermissionStore } from './remote-permission-store'

/**
 * Remote-only role catalogue refresher for split services (including the BFF).
 * Reads identity's catalogue endpoint; never imports database modules.
 */
export class RoleCatalogueRemoteModule extends createModuleContext({
    providers: [
        effectHostProvider(),
        {
            provide: RoleCatalogueRefresher,
            useFactory: (
                clients: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new RoleCatalogueRefresher.live(
                    new RemotePermissionStore(
                        identityCatalogueFetcher({
                            clients,
                            secret: () => secrets.get(),
                            source: 'role-catalogue-refresher',
                        })
                    )
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        serviceLifecycle(RoleCatalogueRefresher),
    ],
    exports: [RoleCatalogueRefresher],
}) {}
