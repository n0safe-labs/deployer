import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ensureDefaultMemberships,
    ensureDefaultOrganization,
} from './repositories/organization.repository'

export type OrganizationBootstrapShape = ServiceLifecycleShape<DatabasePort>

/**
 * Boot-time tenancy backfill.
 *
 * Setup creates the platform's first administrator AFTER migrations have run, so a
 * migration cannot put them in an organization. This task ensures the default
 * organization exists and every existing account has a membership of it:
 * `superAdmin`/`admin` become `owner`, everyone else becomes `member`.
 *
 * Idempotent by construction (insert-if-absent), so every restart is safe and a
 * row an operator already adjusted is never demoted.
 */
export class OrganizationBootstrap extends Context.Service<
    OrganizationBootstrap,
    OrganizationBootstrapShape
>()('identity/OrganizationBootstrap') {
    static readonly live = class OrganizationBootstrapImpl implements OrganizationBootstrapShape {
        onApplicationBootstrap(): Effect.Effect<void, unknown, DatabasePort> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId =
                    yield* ensureDefaultOrganization(database)
                const added = yield* ensureDefaultMemberships(
                    database,
                    organizationId
                )
                yield* Effect.log(
                    `organizations: default tenant ready, ${String(added)} membership(s) added`
                )
            })
        }
    }
}
