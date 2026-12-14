import { Effect } from 'effect'

import type { PermissionStore } from '@deployer/auth/permissions'

import { identityCatalogueFetcher } from './identity-catalogue-fetcher'
import { PermissionStoreService } from './permission-store.service'
import { RemotePermissionStore } from './remote-permission-store'

import type { PlatformSecretShape } from '../modules/auth/orpc/secrets'
import type { GlobalDatabase } from '../modules/database/global/global-database/global-database.service'
import type { ServiceClientShape } from '../../server/service-client/service-client'

export type RoleCatalogueSource = 'auto' | 'database' | 'identity'

export type PermissionStoreSourceDeps = {
    readonly source: RoleCatalogueSource
    readonly mode?: string
    readonly service?: string
    /** The shared database port: identity (and every service not yet split) reads the tables through it. */
    readonly database: { readonly db: GlobalDatabase }
    /** Present only in a process that imported `ServiceClientModule`. */
    readonly clients?: Pick<ServiceClientShape, 'systemActorClientFor'>
    /** Present wherever `NodeStateModule` is imported (every service). */
    readonly secrets?: Pick<PlatformSecretShape, 'get'>
}

/**
 * The `PermissionStore` this process reads the role catalogue through (database-per-service).
 *
 * `database` is today's behaviour and the default: nothing changes until an operator sets `ROLE_CATALOGUE_SOURCE=identity`
 * on a service that no longer shares identity's database. A process asked to use identity but missing what it needs to
 * reach it FAILS AT BOOT with the reason, instead of limping on with the code's declared catalogue: a service that cannot
 * read the live catalogue would silently refuse every custom role.
 *
 * The claim's `source` is a fixed label: it records that the refresher asked, and identity's audit does not need a
 * per-service name for a read-only snapshot.
 */
export function selectPermissionStore(
    deps: PermissionStoreSourceDeps
): PermissionStore {
    if (deps.source !== 'identity') {
        return new PermissionStoreService.live(deps.database)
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
            secret: () => Effect.runPromise(secrets.get()),
            source: 'role-catalogue-refresher',
        })
    )
}
