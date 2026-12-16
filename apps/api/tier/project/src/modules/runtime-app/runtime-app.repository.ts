import { and, eq } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { environments } from '@deployer/schema/global/project/environment'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type ProjectRuntimeAppEnvironmentRow = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string
    readonly name: string
    readonly slug: string
}

export type ProjectRuntimeAppRepositoryShape = {
    readonly environment: (
        claims: WorkloadAssertionClaims
    ) => Promise<ProjectRuntimeAppEnvironmentRow | null>
}

/** Tenant-scoped Drizzle reads for the project domain app routes. */
export class ProjectRuntimeAppRepository extends Context.Service<
    ProjectRuntimeAppRepository,
    ProjectRuntimeAppRepositoryShape
>()('project/RuntimeAppRepository') {
    static readonly live = class ProjectRuntimeAppRepositoryImpl implements ProjectRuntimeAppRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async environment(
            claims: WorkloadAssertionClaims
        ): Promise<ProjectRuntimeAppEnvironmentRow | null> {
            const rows = await this.databaseService.db
                .select({
                    id: environments.id,
                    organizationId: environments.organizationId,
                    projectId: environments.projectId,
                    name: environments.name,
                    slug: environments.slug,
                })
                .from(environments)
                .where(
                    and(
                        eq(environments.id, claims.environmentId),
                        eq(environments.organizationId, claims.organizationId),
                        eq(environments.projectId, claims.projectId)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }
    }
}
