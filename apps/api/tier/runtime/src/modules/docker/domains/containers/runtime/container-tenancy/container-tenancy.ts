/**
 * Container → project tenancy (`CLUSTER-005`).
 *
 * A container the platform deployed carries `deployer.project_id`; the project
 * tier decides who may act on it. Before this, `container:read`/`container:exec`
 * were platform-only gates: an operator opened a shell in ANY project's
 * container and a project member had no path at all. Here the container names its
 * project and the caller must be a member of it — the same ownership +
 * collaborator rule the deployment tier applies.
 *
 * Platform operators keep the bypass (they already hold the platform bundles and
 * the operator gate on the routes); an UNLABELLED container is platform-only,
 * never "everyone's".
 */
import { Context, Effect } from 'effect'

import type { ProjectRole } from '@deployer/auth'
import { DockerEngine } from '@deployer/docker'
import {
    identityInternalReadsContract,
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../../../core/runtime.errors'

/** Platform roles that already hold the docker surface; tenancy does not narrow them. */
export const CONTAINER_TENANCY_BYPASS_ROLES: readonly string[] = [
    'superAdmin',
    'admin',
    'operator',
]

const READ_PROJECT_ROLES: readonly ProjectRole[] = [
    'owner',
    'maintainer',
    'deployer',
    'member',
]
const WRITE_PROJECT_ROLES: readonly ProjectRole[] = [
    'owner',
    'maintainer',
    'deployer',
]

export type ContainerTenancyInput = {
    readonly containerId: string
    readonly actor: {
        readonly id: string
        readonly role?: string | null
    }
    readonly level: 'read' | 'write'
}

export type ContainerTenancyShape = {
    /**
     * Fails unless the caller may act on the container at `level`.
     *
     * A container this node's engine does not know is left to the mesh path: the
     * check runs where the labels are readable, so a remote-node container is not
     * refused for being remote. (Its operations are proxied node-to-node, not
     * re-entered through this controller — `CLUSTER-034` owns that hop.)
     */
    readonly assertAccess: (
        input: ContainerTenancyInput
    ) => Effect.Effect<
        void,
        RuntimeForbidden | RuntimeNotFound | RuntimeInvalid,
        DockerEngine
    >
}

export class ContainerTenancy extends Context.Service<
    ContainerTenancy,
    ContainerTenancyShape
>()('runtime/ContainerTenancy') {
    static readonly live = class ContainerTenancyImpl implements ContainerTenancyShape {
        constructor(private readonly peer?: PeerReads) {}

        assertAccess = (input: ContainerTenancyInput) => {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const inspected = yield* docker.containers
                    .inspect(input.containerId)
                    .pipe(
                        Effect.map((info) => ({ found: true as const, info })),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed({ found: false as const })
                        ),
                        // Any other engine failure refuses the action: it must not
                        // read as "not this node's container" and fall through.
                        Effect.catchTag('DockerInvalid', (error) =>
                            Effect.fail(
                                new RuntimeInvalid({ reason: error.reason })
                            )
                        ),
                        Effect.catchTag('DockerConflict', (error) =>
                            Effect.fail(
                                new RuntimeInvalid({ reason: error.reason })
                            )
                        ),
                        Effect.catchTag('DockerUnavailable', (error) =>
                            Effect.fail(
                                new RuntimeInvalid({ reason: error.reason })
                            )
                        )
                    )
                // Not on this node: the operation will fall back to the mesh.
                if (!inspected.found) return

                const labels: Record<string, string> =
                    inspected.info.Config.Labels

                // The TENANT gate comes before every role shortcut. The active
                // organization must own the service this container belongs to,
                // and the actor must be a member of it. A platform operator does
                // not bypass this: operators switch organizations instead.
                const serviceId = labels['deployer.service_id']
                if (serviceId !== undefined && serviceId !== '') {
                    const organizationId = currentOrganizationId()
                    const peer = yield* requirePeerReads(peerReads).pipe(
                        Effect.mapError(
                            (cause) =>
                                new RuntimeInvalid({
                                    reason: `Service tenant check failed: ${String(cause)}`,
                                })
                        )
                    )
                    const { services: serviceRows } = yield* peer
                        .call(
                            'project',
                            projectInternalReadsContract,
                            (client) =>
                                client.serviceRefs({ ids: [serviceId] })
                        )
                        .pipe(
                            Effect.mapError(
                                (cause) =>
                                    new RuntimeInvalid({
                                        reason: `Service tenant check failed: ${String(cause)}`,
                                    })
                            )
                        )
                    const [service] = serviceRows
                    if (service?.organizationId !== organizationId) {
                        return yield* new RuntimeNotFound({
                            reason: `Service '${serviceId}' not found`,
                        })
                    }
                    const membership = yield* peer
                        .call(
                            'identity',
                            identityInternalReadsContract,
                            (client) =>
                                client.organizationMembership({
                                    organizationId,
                                    userId: input.actor.id,
                                })
                        )
                        .pipe(
                            Effect.mapError(
                                (cause) =>
                                    new RuntimeInvalid({
                                        reason: `Organization membership check failed: ${String(cause)}`,
                                    })
                            )
                        )
                    if (membership.memberId === null) {
                        return yield* new RuntimeForbidden({
                            reason: 'You are not a member of this organization',
                        })
                    }
                }

                // Platform operators keep the bypass for platform-owned (or
                // unlabelled) containers, after the tenant gate above.
                if (
                    input.actor.role !== null &&
                    input.actor.role !== undefined &&
                    CONTAINER_TENANCY_BYPASS_ROLES.includes(input.actor.role)
                ) {
                    return
                }

                const projectId = labels['deployer.project_id']
                if (!projectId) {
                    return yield* new RuntimeForbidden({
                        reason: 'This container is not owned by a project; platform administrators only',
                    })
                }

                const peer = yield* requirePeerReads(peerReads).pipe(
                    Effect.mapError(
                        (cause) =>
                            new RuntimeInvalid({
                                reason: `Project membership could not be checked: ${
                                    cause instanceof Error
                                        ? cause.message
                                        : String(cause)
                                }`,
                            })
                    )
                )
                const { access } = yield* peer
                    .call(
                        'project',
                        projectInternalReadsContract,
                        (client) =>
                            client.projectAccess({
                                projectId,
                                actorId: input.actor.id,
                            })
                    )
                    .pipe(
                        Effect.mapError(
                            (cause) =>
                                new RuntimeInvalid({
                                    reason: `Project membership could not be checked: ${
                                        cause instanceof Error
                                            ? cause.message
                                            : String(cause)
                                    }`,
                                })
                        )
                    )
                if (access === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Project ${projectId} not found`,
                    })
                }
                const allowedRoles =
                    input.level === 'read'
                        ? READ_PROJECT_ROLES
                        : WRITE_PROJECT_ROLES
                const role =
                    access.ownerId === input.actor.id
                        ? 'owner'
                        : (access.collaboratorRole as ProjectRole | null)
                if (role === null || !allowedRoles.includes(role)) {
                    return yield* new RuntimeForbidden({
                        reason: 'You do not have permission to act on this project',
                    })
                }
            })
        }
    }
}
