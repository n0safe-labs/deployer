import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { services } from '@deployer/schema/global/project/deployment'
import { dockerImageSboms } from '@deployer/schema/global/runtime/docker-security-scan'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../core/runtime.errors'

/**
 * The build ledger's view of a project's images.
 *
 * C10's `docker_image_sboms` rows are already the supply-chain record of what
 * this platform built (`image`, `digest`, deployment and service). Joining
 * `services` is what makes the list PROJECT-scoped: a row without a service
 * (an adopted image) cannot be attributed to a project and is not listed.
 */
export type ProjectRegistryLedgerImage = {
    readonly image: string
    readonly digest: string
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly createdAt: Date
}

export type ProjectRegistryImageLedgerShape = {
    readonly listProjectImages: (
        projectId: string
    ) => Effect.Effect<
        readonly ProjectRegistryLedgerImage[],
        RuntimeInvalid,
        RuntimeDb | RuntimeDatabasePort
    >
}

function ledgerFailure(): RuntimeInvalid {
    return new RuntimeInvalid({
        reason: 'The project build ledger could not be read.',
    })
}

class ProjectRegistryImageLedgerImpl implements ProjectRegistryImageLedgerShape {
    listProjectImages(
        projectId: string
    ): ReturnType<ProjectRegistryImageLedgerShape['listProjectImages']> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database
                .use(async (db) => {
                    const rows = await db
                        .select({
                            image: dockerImageSboms.image,
                            digest: dockerImageSboms.digest,
                            deploymentId: dockerImageSboms.deploymentId,
                            serviceId: dockerImageSboms.serviceId,
                            createdAt: dockerImageSboms.createdAt,
                        })
                        .from(dockerImageSboms)
                        .innerJoin(
                            services,
                            eq(services.id, dockerImageSboms.serviceId)
                        )
                        .where(eq(services.projectId, projectId))
                        .orderBy(desc(dockerImageSboms.createdAt))
                    return rows.map((row) => ({
                        image: row.image,
                        digest: row.digest,
                        deploymentId: row.deploymentId,
                        serviceId: row.serviceId,
                        createdAt: row.createdAt,
                    }))
                })
                .pipe(Effect.mapError(() => ledgerFailure()))
        })
    }
}

export class ProjectRegistryImageLedger extends Context.Service<
    ProjectRegistryImageLedger,
    ProjectRegistryImageLedgerShape
>()('runtime/ProjectRegistryImageLedger') {
    static readonly live = ProjectRegistryImageLedgerImpl
}
