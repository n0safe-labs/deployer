import { Context } from 'effect'

import type { Actor, CapabilitySet, Scope } from '@deployer/auth/authz'
import type {
    PermissionCatalogue,
    PermissionStore,
} from '@deployer/auth/permissions'

import { roleTableStore } from './access-policy/access-policy'
import { loadRoleCatalogue } from './role-catalogue.loader'

import type { GlobalDatabase } from '../modules/database/global/global-database/global-database.service'

/**
 * The process's `PermissionStore` (`AUTHZ-019`): the ONE place a service reaches identity's authz tables.
 *
 * `capabilities` answers from the installed snapshot (no database call per decision); `snapshot` is the read identity is
 * the only writer of. `RoleCatalogueRefresher` depends on this port, not on the `roles` table, so the read path is
 * replaceable with a snapshot endpoint later without touching the refresher.
 */
export class PermissionStoreService extends Context.Service<
    PermissionStoreService,
    PermissionStore
>()('shared/PermissionStoreService') {
    static readonly live = class PermissionStoreServiceImpl implements PermissionStore {
        constructor(
            private readonly database: { readonly db: GlobalDatabase }
        ) {}

        capabilities(actor: Actor, scope: Scope): Promise<CapabilitySet> {
            return roleTableStore().capabilities(actor, scope)
        }

        snapshot(): Promise<PermissionCatalogue> {
            return loadRoleCatalogue(this.database.db)
        }
    }
}
