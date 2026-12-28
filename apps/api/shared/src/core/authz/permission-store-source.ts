import { identityCatalogueFetcher } from './identity-catalogue-fetcher'
import { PermissionStoreService } from './permission-store.service'
import { RemotePermissionStore } from './remote-permission-store'

import type { PermissionStore } from '@deployer/auth/permissions'
import type { ServiceClientRegistry } from '../../server/service-client/service-client'
import type { PlatformSecretShape } from '../modules/auth/orpc/secrets'
import type { GlobalDatabase } from '../modules/database/global/global-database/global-database.service'
import type { PlatformControlStoreShape } from '../modules/platform-control/platform-control.store'

export type RoleCatalogueSource = 'database' | 'identity'

/** The configured value: `auto` derives the source from `DB_SERVICE` (identity vs non-identity), the other two pin it. */
export type RoleCatalogueSourceConfig = 'auto' | RoleCatalogueSource

/**
 * The source a process must ACTUALLY read the catalogue from.
 *
 * Database-per-service is mandatory, so `auto` is derived, not guessed: only identity owns the `roles` / `authz_*` tables,
 * so every non-identity service/process has its own database with no roles tables and asks identity's endpoint, the single
 * writer. A process with no `DB_SERVICE` is non-identity too and asks identity.
 *
 * An explicit `database` on a non-identity service/process is a CONTRADICTION: the tables it names cannot exist in its own
 * database. Throwing at boot names the service and the wrong setting, rather than silently querying tables that are not
 * there and denying every custom role. Explicit `identity` always asks identity.
 */
export function resolveRoleCatalogueSource(input: {
    readonly configured: RoleCatalogueSourceConfig
    readonly service: string | undefined
}): RoleCatalogueSource {
    const { configured, service } = input
    const ownsTables = service === 'identity'

    if (configured === 'auto') {
        return ownsTables ? 'database' : 'identity'
    }

    if (configured === 'database') {
        if (!ownsTables) {
            const target =
                service === undefined
                    ? 'this non-identity process'
                    : `non-identity split service "${service}"`
            throw new Error(
                `ROLE_CATALOGUE_SOURCE=database cannot work for ${target}: its own database has no roles tables — use ROLE_CATALOGUE_SOURCE=auto or identity`
            )
        }
        return 'database'
    }

    return 'identity'
}

export type PermissionStoreSourceDeps = {
    /** The configured source: `auto` (the default) derives it from `DB_SERVICE` (identity vs non-identity). */
    readonly source: RoleCatalogueSourceConfig
    /** This process's service name (`DB_SERVICE`), absent on a process that has not named one. */
    readonly service: string | undefined
    /** Identity's database port: only identity owns the catalogue tables and reads them through it. */
    readonly database: { readonly db: GlobalDatabase }
    /** Present only in a process that imported `ServiceClientModule`. */
    readonly clients?: Pick<ServiceClientRegistry, 'systemActorEffectFor'>
    /** Present wherever `NodeStateModule` is imported (every service). */
    readonly secrets?: Pick<PlatformSecretShape, 'get'>
    /** Platform-table control seam for the authz kill-switch/config reads. */
    readonly platform?: PlatformControlStoreShape
}

/**
 * The `PermissionStore` this process reads the role catalogue through (database-per-service).
 *
 * The source is resolved FIRST (`resolveRoleCatalogueSource`): `auto` keeps identity on its own tables and sends every
 * non-identity service/process to identity's endpoint. An explicit choice that contradicts that fails the boot. A process
 * told to use identity but missing what it needs to reach it also FAILS AT BOOT with the reason, instead of limping on
 * with the code's declared catalogue: a service that cannot read the live catalogue would silently refuse every custom
 * role.
 *
 * The claim's `source` is a fixed label: it records that the refresher asked, and identity's audit does not need a
 * per-service name for a read-only snapshot.
 */
export function selectPermissionStore(
    deps: PermissionStoreSourceDeps
): PermissionStore {
    const source = resolveRoleCatalogueSource({
        configured: deps.source,
        service: deps.service,
    })

    if (source === 'database') {
        return new PermissionStoreService.live(
            deps.database,
            deps.platform
        )
    }

    if (deps.clients === undefined) {
        throw new Error(
            'ROLE_CATALOGUE_SOURCE=identity needs the service client: import ServiceClientModule.forRoot() in this app'
        )
    }
    if (deps.secrets === undefined) {
        throw new Error(
            'ROLE_CATALOGUE_SOURCE=identity needs the platform secret to sign the claim it sends to identity'
        )
    }

    const secrets = deps.secrets
    return new RemotePermissionStore(
        identityCatalogueFetcher({
            clients: deps.clients,
            secret: () => secrets.get(),
            source: 'role-catalogue-refresher',
        })
    )
}
