import { eq } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { organization } from '@deployer/schema/global/identity/organization'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type IdentityRuntimeAppOrganizationRow = {
    readonly id: string
    readonly name: string
}

export type IdentityRuntimeAppRepositoryShape = {
    readonly organization: (
        claims: WorkloadAssertionClaims
    ) => Promise<IdentityRuntimeAppOrganizationRow | null>
}

/** Tenant-scoped Drizzle reads for the identity domain app routes. */
export class IdentityRuntimeAppRepository extends Context.Service<
    IdentityRuntimeAppRepository,
    IdentityRuntimeAppRepositoryShape
>()('identity/RuntimeAppRepository') {
    static readonly live = class IdentityRuntimeAppRepositoryImpl implements IdentityRuntimeAppRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async organization(
            claims: WorkloadAssertionClaims
        ): Promise<IdentityRuntimeAppOrganizationRow | null> {
            const rows = await this.databaseService.db
                .select({
                    id: organization.id,
                    name: organization.name,
                })
                .from(organization)
                .where(eq(organization.id, claims.organizationId))
                .limit(1)
            return rows[0] ?? null
        }
    }
}
