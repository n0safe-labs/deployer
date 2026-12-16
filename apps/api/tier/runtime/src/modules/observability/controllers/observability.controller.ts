import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    observabilityContract,
    observabilityScrapeContract,
} from '@deployer/runtime-contracts'
import {
    logsContract,
    logsExplorerContract,
} from '@deployer/runtime-contracts/modules/logs'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { attempt } from '@deployer/shared/core/utils/effects'
import { RuntimeNotFound } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'
import { ObservabilityScrapeService } from '../services/observability-scrape.service'
import { RuntimeLogsReadService } from '../services/runtime-logs-read.service'

/** Anyone who may read the service may read its persisted logs. */
const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const

/**
 * Project membership is decided beside the data (`SEC-010`): the runtime cannot see the
 * project tier's collaborator rows, so the handler resolves the service's project and
 * asserts the caller's role before any log or descriptor is read.
 */
const READ_SCOPE_REASON =
    'the observability handler resolves the service\u2019s project and asserts the caller\u2019s project role before reading logs or settings'

@Controller()
export class ObservabilityController {
    @Implement(observabilityScrapeContract)
    scrape() {
        return procedure(observabilityScrapeContract)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const scrape = yield* ObservabilityScrapeService
                return yield* scrape.resolve({
                    serviceId: input.query.serviceId,
                    requesterId: callerId(context),
                })
            })
    }

    /**
     * The persisted log history of one service.
     *
     * A service's output names its hosts, its dependencies and often its errors; the
     * BFF re-checks the caller's project role before calling, and the runtime keeps
     * this surface authenticated for a direct caller too.
     */
    @Implement(observabilityContract.logs)
    logs() {
        return procedure(observabilityContract.logs)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const logs = yield* RuntimeLogsReadService
                const deployments = yield* DeploymentRepositoryPort
                const access = yield* ProjectAccessService
                const requesterId = callerId(context)

                const projectId = yield* attempt(() =>
                    deployments.getServiceProjectId(input.query.serviceId)
                )
                if (projectId === null) {
                    throw new RuntimeNotFound({
                        reason: `Service '${input.query.serviceId}' not found`,
                    })
                }
                yield* access.assertProjectAccess(
                    projectId,
                    requesterId,
                    READ_ROLES
                )

                return yield* logs.read(input.query)
            })
    }

    /**
     * The cross-service explorer read.
     *
     * The BFF resolves the caller's visible services and sends their ids; the
     * runtime applies the store predicate over exactly those services. It does
     * not decide membership (it cannot see the project tier's rows), and the
     * delegated-access middleware keeps the surface authenticated for a direct
     * caller too.
     */
    @Implement(logsExplorerContract)
    exploreLogs() {
        return procedure(logsExplorerContract)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const logs = yield* RuntimeLogsReadService
                const deployments = yield* DeploymentRepositoryPort
                const access = yield* ProjectAccessService
                const requesterId = callerId(context)

                // The caller supplies the service ids, so every one of them must
                // resolve to a project the caller may read. Deduplicate projects
                // so a selection of ten replicas is one access check per project.
                const projectIds = new Set<string>()
                for (const serviceId of input.query.serviceIds) {
                    const projectId = yield* attempt(() =>
                        deployments.getServiceProjectId(serviceId)
                    )
                    if (projectId === null) {
                        throw new RuntimeNotFound({
                            reason: `Service '${serviceId}' not found`,
                        })
                    }
                    projectIds.add(projectId)
                }
                for (const projectId of projectIds) {
                    yield* access.assertProjectAccess(
                        projectId,
                        requesterId,
                        READ_ROLES
                    )
                }

                return yield* logs.explore(input.query)
            })
    }
    /**
     * The fleet-wide durable log stream.
     *
     * Same authorization shape as the explorer read: every service id the caller names is
     * resolved to its project and asserted before the store stream is opened. The stream
     * emits persisted lines (with their node attribution) and fails when the store fails.
     */
    @Implement(logsContract.stream)
    streamLogs() {
        return procedure(logsContract.stream)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const logs = yield* RuntimeLogsReadService
                const deployments = yield* DeploymentRepositoryPort
                const access = yield* ProjectAccessService
                const requesterId = callerId(context)

                const projectIds = new Set<string>()
                for (const serviceId of input.query.serviceIds) {
                    const projectId = yield* attempt(() =>
                        deployments.getServiceProjectId(serviceId)
                    )
                    if (projectId === null) {
                        throw new RuntimeNotFound({
                            reason: `Service '${serviceId}' not found`,
                        })
                    }
                    projectIds.add(projectId)
                }
                for (const projectId of projectIds) {
                    yield* access.assertProjectAccess(
                        projectId,
                        requesterId,
                        READ_ROLES
                    )
                }

                return yield* logs.stream(input.query)
            })
    }
}

function callerId(context: {
    readonly auth: { readonly user: { readonly id: string } | null }
}): string {
    if (context.auth.user === null) {
        throw new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
    }
    return context.auth.user.id
}
