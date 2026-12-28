import type { Context } from 'effect'

import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'

import { EnvModule } from '../../config/env/env.module'
import { EnvService } from '../../config/env/env.service'
import { ServiceClients } from '../../server/service-client/service-client'
import { PlatformSecret } from '../modules/auth/orpc/secrets'
import { BackgroundDatabasePort } from '../modules/database/storage'
import { PlatformControlStore } from '../modules/platform-control/platform-control.store'

import { selectPermissionStore } from './permission-store-source'
import { PermissionStoreService } from './permission-store.service'

import type { PermissionStore } from '@deployer/auth/permissions'
import type { ServiceClientRegistry } from '../../server/service-client/service-client'
import type { PlatformSecretShape } from '../modules/auth/orpc/secrets'
import type { PlatformControlStoreShape } from '../modules/platform-control/platform-control.store'

export {
    RoleCatalogueRefresher,
    type RoleCatalogueRefresherShape,
} from './role-catalogue-refresher'
import { RoleCatalogueRefresher } from './role-catalogue-refresher'

/**
 * The catalogue refresher, registered once per process.
 *
 * Imported by every service's root module: the authz gate (`SEC-062`) decides from this snapshot, so a service without
 * it would answer from the code table and refuse every CUSTOM role. The database is a global module, so importing this
 * one only adds the provider.
 */
export class RoleCatalogueModule extends createModuleContext({
    imports: [EnvModule],
    providers: [
        effectHostProvider(),
        {
            // The source is `ROLE_CATALOGUE_SOURCE`: `auto` (the default) derives it from `DB_SERVICE` — identity reads
            // the tables directly, every non-identity service/process asks identity's endpoint because its own database
            // has no `roles` tables. `database`/`identity` pin it; a pin that contradicts that fails at boot. The client
            // and the secret are OPTIONAL injections: the database source (identity) never needs either, and a missing
            // one fails boot only when the resolved source is `identity`.
            provide: PermissionStoreService,
            useFactory: (
                database: Context.Service.Shape<typeof BackgroundDatabasePort>,
                env: EnvService,
                clients: ServiceClientRegistry | undefined,
                secrets: PlatformSecretShape | undefined,
                platform: PlatformControlStoreShape | undefined
            ) =>
                selectPermissionStore({
                    source: env.get('ROLE_CATALOGUE_SOURCE'),
                    service: env.get('DB_SERVICE'),
                    database,
                    clients,
                    secrets,
                    platform,
                }),
            inject: [
                BackgroundDatabasePort,
                EnvService,
                { token: ServiceClients, optional: true },
                { token: PlatformSecret, optional: true },
                { token: PlatformControlStore, optional: true },
            ],
        },
        {
            provide: RoleCatalogueRefresher,
            useFactory: (store: PermissionStore) =>
                new RoleCatalogueRefresher.live(store),
            inject: [PermissionStoreService],
        },
        serviceLifecycle(RoleCatalogueRefresher),
    ],
    exports: [PermissionStoreService, RoleCatalogueRefresher],
}) {}
