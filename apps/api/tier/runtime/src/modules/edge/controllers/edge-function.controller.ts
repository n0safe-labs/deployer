import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    edgeFunctionCreateContract,
    edgeFunctionDeleteContract,
    edgeFunctionDeployContract,
    edgeFunctionDeploymentsContract,
    edgeFunctionGetContract,
    edgeFunctionListContract,
    edgeFunctionRollbackContract,
    edgeFunctionUpdateContract,
    edgeFunctionVersionsContract,
} from '@deployer/runtime-contracts/modules/edge'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { EDGE_PLATFORM_ROLES } from '../edge.rules'
import { EdgeFunctionService } from '../services/edge-function.service'

/**
 * Project membership is decided beside the data (`SEC-010`): this service cannot
 * see the project tier's collaborator rows, so every handler delegates the
 * project check to `EdgeFunctionService`, which resolves the function's project
 * and asserts the caller's role before acting.
 */
const SCOPE_REASON =
    'the edge-function service resolves the function\u2019s project and asserts the caller\u2019s project role before reading or writing it'

/** A deploy/rollback refusal is a typed result; the controller never turns it into a 5xx. */
@Controller()
export class EdgeFunctionController {
    @Implement(edgeFunctionListContract)
    list() {
        return procedure(edgeFunctionListContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...EDGE_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const functions = yield* EdgeFunctionService
                const rows = yield* functions.list({
                    ...(input.query.projectId === undefined
                        ? {}
                        : { projectId: input.query.projectId }),
                    ...(input.query.serviceId === undefined
                        ? {}
                        : { serviceId: input.query.serviceId }),
                    limit: input.query.limit,
                    requesterId: callerId(context),
                })
                return {
                    data: rows,
                    generatedAt: new Date().toISOString(),
                }
            })
    }

    @Implement(edgeFunctionGetContract)
    get() {
        return procedure(edgeFunctionGetContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...EDGE_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const functions = yield* EdgeFunctionService
                return yield* functions.get({
                    id: input.params.id,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(edgeFunctionCreateContract)
    create() {
        return procedure(edgeFunctionCreateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...EDGE_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const functions = yield* EdgeFunctionService
                return yield* functions.create({
                    body: input,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(edgeFunctionUpdateContract)
    update() {
        return procedure(edgeFunctionUpdateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...EDGE_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const functions = yield* EdgeFunctionService
                return yield* functions.update({
                    id: input.params.id,
                    body: input.body,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(edgeFunctionDeleteContract)
    delete() {
        return procedure(edgeFunctionDeleteContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...EDGE_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const functions = yield* EdgeFunctionService
                yield* functions.remove({
                    id: input.params.id,
                    requesterId: callerId(context),
                })
                return { deleted: true as const }
            })
    }

    @Implement(edgeFunctionVersionsContract)
    versions() {
        return procedure(edgeFunctionVersionsContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...EDGE_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const functions = yield* EdgeFunctionService
                return {
                    data: yield* functions.versions({
                        id: input.params.id,
                        requesterId: callerId(context),
                    }),
                }
            })
    }

    @Implement(edgeFunctionDeployContract)
    deploy() {
        return procedure(edgeFunctionDeployContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...EDGE_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const functions = yield* EdgeFunctionService
                return yield* functions.deploy({
                    id: input.params.id,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(edgeFunctionRollbackContract)
    rollback() {
        return procedure(edgeFunctionRollbackContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...EDGE_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const functions = yield* EdgeFunctionService
                return yield* functions.rollback({
                    id: input.params.id,
                    version: input.body.version,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(edgeFunctionDeploymentsContract)
    deployments() {
        return procedure(edgeFunctionDeploymentsContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...EDGE_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const functions = yield* EdgeFunctionService
                return {
                    data: yield* functions.deployments({
                        id: input.params.id,
                        limit: input.query.limit,
                        requesterId: callerId(context),
                    }),
                }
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
