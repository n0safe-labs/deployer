import {
    Inject,
    Injectable,
    Logger,
    type OnApplicationBootstrap,
} from '@nestjs/common'

import { Effect } from 'effect'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import { SYSTEM_ROLES_TABLE } from '@deployer/auth/authz'
import { installAuthzBootReadiness } from '@deployer/shared/core/authz/boot-invariant'

import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import {
    countActiveUsersWithRole,
    upsertRoleTemplates,
    upsertRoles,
    type RoleSeedRow,
    type RoleTemplateSeedRow,
} from './role.repository'

/**
 * The built-in roles as rows.
 *
 * `SYSTEM_ROLES_TABLE` stays the declaration: the ids, the catalog permissions and the ranks are code, so a role that
 * does not exist cannot be seeded. The table is what makes a role editable and queryable without a deploy.
 */
export const systemRolesAsRows = (): RoleSeedRow[] =>
    Object.values(SYSTEM_ROLES_TABLE).map((role) => ({
        name: role.name,
        scope: role.scope,
        rank: role.rank,
        label: role.label ?? role.name,
        description: role.description ?? null,
        color: role.color ?? null,
        isSystem: true,
        permissions: [...role.permissions],
    }))

/**
 * The same roles as EDITOR templates (`AUTHZ-040`).
 *
 * `slug` is the role name, so the editor route (`/role-templates/{slug}/diff`) and the
 * catalog name the same thing. `base_role_slug` is null: a seeded template is a base,
 * not a clone. Seeding templates grants nothing, so this path never bumps the epoch.
 */
export const systemRoleTemplatesAsRows = (): RoleTemplateSeedRow[] =>
    Object.values(SYSTEM_ROLES_TABLE).map((role) => ({
        slug: role.name,
        name: role.name,
        label: role.label ?? role.name,
        description: role.description ?? null,
        scope: role.scope,
        baseRoleSlug: null,
        rank: role.rank,
        permissions: [...role.permissions],
        kind: 'system' as const,
    }))

/**
 * Keep the `roles` table in sync with the code that declares it, then prove the platform still has an owner (`SEC-081`).
 *
 * Boot, not a migration: the seed is idempotent (upsert on `(scope, name)`), so a deployment that adds a permission to a
 * built-in role refreshes the row on restart, and a custom role stored beside it is never touched.
 */
@Injectable()
export class RoleSeeder implements OnApplicationBootstrap {
    private readonly logger = new Logger(RoleSeeder.name)

    constructor(
        @Inject(DatabasePort) private readonly database: DatabaseShape
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        const rows = systemRolesAsRows()
        const templates = systemRoleTemplatesAsRows()
        const database = this.database
        const logger = this.logger
        // Nest's lifecycle hook is a Promise boundary; bridge the Effect-native DB work once here.
        const activeOwners = await runPromiseUnwrapped(
            Effect.gen(function* () {
                yield* upsertRoles(database, rows)
                yield* upsertRoleTemplates(database, templates)
                yield* Effect.sync(() => {
                    logger.log(
                        `roles: ${String(rows.length)} built-in roles synchronised, ${String(templates.length)} templates`
                    )
                })
                // A catalogue without a usable owner is a lock-out waiting to happen: say so at boot, loudly, instead of
                // serving a platform nobody can administer. Readiness consumes this (`SEC-081`); recovery is the host CLI.
                return yield* countActiveUsersWithRole(database, 'superAdmin')
            })
        )

        const readiness = installAuthzBootReadiness({
            roles: rows.map((row) => ({
                name: row.name,
                permissions: row.permissions,
            })),
            activeOwners,
        })
        if (!readiness.ready) {
            for (const violation of readiness.violations) {
                this.logger.error(`authz not ready: ${violation.message}`)
            }
        }
    }
}
