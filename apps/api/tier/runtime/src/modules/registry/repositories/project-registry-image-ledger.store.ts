import { desc, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { dockerImageSboms } from '@deployer/schema/global/runtime/docker-security-scan'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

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
        DatabasePort
    >
}

function ledgerFailure(): RuntimeInvalid {
    return new RuntimeInvalid({
        reason: 'The project build ledger could not be read.',
    })
}

class ProjectRegistryImageLedgerImpl implements ProjectRegistryImageLedgerShape {
    constructor(private readonly peer?: PeerReads) {}

    listProjectImages(
        projectId: string
    ): ReturnType<ProjectRegistryImageLedgerShape['listProjectImages']> {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceRefs({ projectId, limit: 500 })
            )
            const serviceIds = services.map((service) => service.id)
            if (serviceIds.length === 0) return []
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            image: dockerImageSboms.image,
                            digest: dockerImageSboms.digest,
                            deploymentId: dockerImageSboms.deploymentId,
                            serviceId: dockerImageSboms.serviceId,
                            createdAt: dockerImageSboms.createdAt,
                        })
                        .from(dockerImageSboms)
                        .where(
                            inArray(dockerImageSboms.serviceId, serviceIds)
                        )
                        .orderBy(desc(dockerImageSboms.createdAt))
                    return rows.map((row) => ({
                        image: row.image,
                        digest: row.digest,
                        deploymentId: row.deploymentId,
                        serviceId: row.serviceId,
                        createdAt: row.createdAt,
                    }))
                })
            )
        }).pipe(Effect.mapError(() => ledgerFailure()))
    }
}

export class ProjectRegistryImageLedger extends Context.Service<
    ProjectRegistryImageLedger,
    ProjectRegistryImageLedgerShape
>()('runtime/ProjectRegistryImageLedger') {
    static readonly live = ProjectRegistryImageLedgerImpl
}
