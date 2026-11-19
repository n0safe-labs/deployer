import { Context, Effect } from 'effect'

import type {
    PermissionCatalogue,
    PermissionStore,
} from '@deployer/auth/permissions'
import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
    type ServiceLifecycleShape,
} from '@deployer/nest-effect'

import { EnvModule } from '../../config/env/env.module'
import { EnvService } from '../../config/env/env.service'
import { ServiceClient } from '../../server/service-client'
import { PlatformSecret } from '../modules/auth/orpc/secrets'
import { DatabasePort } from '../modules/database/storage'

import { installAuthzSettings } from './access-policy'
import { PermissionStoreService } from './permission-store.service'
import { selectPermissionStore } from './permission-store-source'
import { installRoleSnapshot } from './role-catalog'

import type { PlatformSecretShape } from '../modules/auth/orpc/secrets'
import type { ServiceClientShape } from '../../server/service-client'

/** How stale a permission snapshot may be before it is reloaded (`SEC-055`, ≤30 s). */
const REFRESH_INTERVAL_MS = 30_000

export type RoleCatalogueRefresherShape = ServiceLifecycleShape & {
    /** Read the catalogue now — the write path calls this so an edit is visible before the next tick. Never fails. */
    readonly refresh: () => Effect.Effect<void>
}

/**
 * Keeps this process's authorization snapshot in step with identity's policy (`AUTHZ-019`).
 *
 * The read goes through the `PermissionStore` port, never the `roles` table: identity is the single writer, and swapping
 * the source for an identity endpoint is one Layer. Loaded once at boot — after the seed, in module order
 * (`onApplicationBootstrap`) — then every 30 s. A write that changes the catalogue also refreshes directly in the service
 * that owns it (identity's `RoleService`), so a single replica sees an edit immediately; the interval is what makes a
 * SECOND replica catch up.
 *
 * A failed read keeps the previous snapshot: a database blip must not turn every permission check into a denial.
 */
export class RoleCatalogueRefresher extends Context.Service<
    RoleCatalogueRefresher,
    RoleCatalogueRefresherShape
>()('shared/RoleCatalogueRefresher') {
    /** The store is a constructor argument: `run` is a lifecycle member, whose channel cannot yield it. */
    static readonly live = class RoleCatalogueRefresherImpl implements RoleCatalogueRefresherShape {
        constructor(
            private readonly store: PermissionStore,
            private readonly refreshIntervalMs: number = REFRESH_INTERVAL_MS
        ) {}

        refresh(): Effect.Effect<void> {
            const store = this.store
            const snapshot = store.snapshot
            if (snapshot === undefined) {
                return Effect.logWarning(
                    'role catalogue refresh skipped: the PermissionStore has no snapshot source'
                )
            }
            const read = (): Promise<PermissionCatalogue> => {
                if (store.snapshot === undefined) {
                    return Promise.reject(
                        new Error('the PermissionStore has no snapshot source')
                    )
                }
                // Call through the store: detaching the method loses `this`
                // (`this.database` in PermissionStoreService).
                return store.snapshot()
            }
            return Effect.tryPromise<PermissionCatalogue, unknown>({
                try: read,
                catch: (error) => error,
            }).pipe(
                Effect.map((catalogue) => {
                    installRoleSnapshot(catalogue.epoch, catalogue.roles)
                    // `AUTHZ-020`: the per-area flags are read on the same tick as the catalogue they govern.
                    installAuthzSettings(
                        catalogue.modes ?? {},
                        catalogue.killSwitch ?? null
                    )
                }),
                Effect.catch((error) =>
                    Effect.logWarning(
                        `role catalogue refresh failed, keeping the previous snapshot: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`
                    )
                )
            )
        }

        onApplicationBootstrap(): Effect.Effect<void> {
            return this.refresh()
        }

        // The runner owns the fiber and interrupts it at shutdown: a refresh never keeps the process alive.
        run(): Effect.Effect<never> {
            return Effect.forever(
                Effect.sleep(this.refreshIntervalMs).pipe(
                    Effect.andThen(this.refresh())
                )
            )
        }
    }
}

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
            // Where the catalogue is read from is `ROLE_CATALOGUE_SOURCE`: `database` (default, the tables shared with identity) or
            // `identity` (its catalogue endpoint, for a service with its own database). The client and the secret are OPTIONAL
            // injections: identity and the BFF never import the service client, and `database` mode does not need either.
            provide: PermissionStoreService,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>,
                env: EnvService,
                clients: ServiceClientShape | undefined,
                secrets: PlatformSecretShape | undefined
            ) =>
                selectPermissionStore({
                    source: env.get('ROLE_CATALOGUE_SOURCE'),
                    database,
                    clients,
                    secrets,
                }),
            inject: [
                DatabasePort,
                EnvService,
                { token: ServiceClient, optional: true },
                { token: PlatformSecret, optional: true },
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
