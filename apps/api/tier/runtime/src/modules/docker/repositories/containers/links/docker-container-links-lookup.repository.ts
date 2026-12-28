import { inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DockerContainer } from '@deployer/contracts-entities'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import {
    collectContainerLinkIds,
    type ContainerLinkRows,
    type LinkInclusion,
} from './container-link-assembly/container-link-assembly'

const PEER_IDS_MAX = 500

function chunksOf<T>(items: readonly T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let index = 0; index < items.length; index += size) {
        chunks.push(items.slice(index, index + size))
    }
    return chunks
}

export type DockerContainerLinksLookupShape = {
    /** The deployment, service and project rows the containers link to, found in that order (each step adds the next ids). */
    readonly lookup: (
        containers: readonly DockerContainer[],
        include: LinkInclusion
    ) => Effect.Effect<
        ContainerLinkRows,
        StorageFailure,
        DatabasePort
    >
}

/** Reads what containers link to; a constant that takes the database from the Effect context when it runs. */
export class DockerContainerLinksLookup extends Context.Service<
    DockerContainerLinksLookup,
    DockerContainerLinksLookupShape
>()('runtime/DockerContainerLinksLookup') {
    static readonly live = class DockerContainerLinksLookupImpl implements DockerContainerLinksLookupShape {
        constructor(private readonly peer?: PeerReads) {}

        lookup = (
            containers: readonly DockerContainer[],
            include: LinkInclusion
        ) => {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const peer = yield* requirePeerReads(peerReads)
                const ids = collectContainerLinkIds(containers, include)

                const localDeploymentRows =
                    ids.deploymentIds.size === 0
                        ? []
                        : yield* storage(database, (db) =>
                              db
                                  .select({
                                      id: deployments.id,
                                      serviceId: deployments.serviceId,
                                      environment: deployments.environment,
                                      status: deployments.status,
                                      containerName: deployments.containerName,
                                      containerImage:
                                          deployments.containerImage,
                                      domainUrl: deployments.domainUrl,
                                      healthCheckUrl: deployments.healthCheckUrl,
                                      createdAt: deployments.createdAt,
                                      updatedAt: deployments.updatedAt,
                                  })
                                  .from(deployments)
                                  .where(
                                      inArray(deployments.id, [
                                          ...ids.deploymentIds,
                                      ])
                                  )
                          )

                if (include.service)
                    for (const row of localDeploymentRows)
                        ids.serviceIds.add(row.serviceId)

                const serviceIdsToFetch = new Set(ids.serviceIds)
                for (const row of localDeploymentRows)
                    serviceIdsToFetch.add(row.serviceId)

                const serviceById = new Map<
                    string,
                    {
                        readonly id: string
                        readonly projectId: string
                        readonly name: string
                        readonly type: string
                        readonly isActive: boolean
                        readonly updatedAt: Date
                        readonly customDomains: readonly string[] | null
                        readonly resourceLimits: unknown
                        readonly environmentVariables: Readonly<
                            Record<string, string>
                        > | null
                    }
                >()
                for (const chunk of chunksOf(
                    [...serviceIdsToFetch],
                    PEER_IDS_MAX
                )) {
                    const { services: rows } = yield* peer.call(
                        'project',
                        projectInternalReadsContract,
                        (client) => client.serviceRefs({ ids: chunk })
                    )
                    for (const row of rows) serviceById.set(row.id, row)
                }

                const deploymentRows = localDeploymentRows.flatMap((row) => {
                    const service = serviceById.get(row.serviceId)
                    return service === undefined
                        ? []
                        : [{ ...row, projectId: service.projectId }]
                })
                if (include.project)
                    for (const row of deploymentRows)
                        ids.projectIds.add(row.projectId)

                const serviceRows = [...ids.serviceIds].flatMap((id) => {
                    const service = serviceById.get(id)
                    return service === undefined
                        ? []
                        : [
                              {
                                  id: service.id,
                                  projectId: service.projectId,
                                  name: service.name,
                                  type: service.type,
                                  isActive: service.isActive,
                                  updatedAt: service.updatedAt,
                                  customDomains: service.customDomains,
                                  resourceLimits: service.resourceLimits,
                                  environmentVariables:
                                      service.environmentVariables,
                              },
                          ]
                })
                if (include.project)
                    for (const row of serviceRows)
                        ids.projectIds.add(row.projectId)

                const projectRows: {
                    readonly id: string
                    readonly name: string
                    readonly baseDomain: string | null
                    readonly updatedAt: Date
                }[] = []
                for (const chunk of chunksOf(
                    [...ids.projectIds],
                    PEER_IDS_MAX
                )) {
                    const { projects } = yield* peer.call(
                        'project',
                        projectInternalReadsContract,
                        (client) => client.projectRefs({ ids: chunk })
                    )
                    for (const row of projects)
                        projectRows.push({
                            id: row.id,
                            name: row.name,
                            baseDomain: row.baseDomain,
                            updatedAt: row.updatedAt,
                        })
                }

                return {
                    deployments: deploymentRows,
                    services: serviceRows,
                    projects: projectRows,
                }
            })
        }
    }
}
