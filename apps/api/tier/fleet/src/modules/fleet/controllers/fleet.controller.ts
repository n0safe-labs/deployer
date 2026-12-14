import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { nodesContract } from '@deployer/fleet-contracts'
import { accessRequired, accessSelf, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { Node } from '../../../core/access/fleet.resources'
import { FleetService } from '../services/fleet/fleet.service'
import { NodeLifecycleService } from '../services/node-lifecycle/node-lifecycle.service'

/**
 * Fleet Controller — implements the `nodes.*` ORPC contract.
 * Backed by the cluster fleet tables (cluster_nodes, allocations, admission requests).
 *
 * Every handler resolves `FleetService` from the module's Effect context and runs its use case
 * through the `.effect()` boundary, which provides the actor and correlation id and maps failures.
 *
 * NOTE: the contract must be referenced through `nodesContract.*`
 * so the `/nodes` router prefix is preserved in the mapped Nest routes.
 */

/** Capacity, allocations and admission decisions are operational acts; self-service stays per-user. */
const FLEET_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

/** Why a caller may see its own admission: the handler scopes the read to `context.auth.user.id`. */
const SELF_REASON =
    "a node owner reads and files their own admission, never someone else's"

@Controller()
export class FleetController {
    @Implement(nodesContract.listServers)
    listServers() {
        return procedure(nodesContract.listServers)
            .use(requireAuth())
            .use(accessRequired(Node.can('read')))
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.listServers()
            })
    }

    @Implement(nodesContract.metricsHistory)
    metricsHistory() {
        return procedure(nodesContract.metricsHistory)
            .use(requireAuth())
            .use(accessRequired(Node.can('read')))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.metricsHistory(input)
            })
    }

    @Implement(nodesContract.setServerCapacity)
    setServerCapacity() {
        return procedure(nodesContract.setServerCapacity)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(FLEET_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                const result = yield* fleet.setServerCapacity(input)
                return { status: 201 as const, body: result }
            })
    }

    @Implement(nodesContract.listAllocations)
    listAllocations() {
        return procedure(nodesContract.listAllocations)
            .use(requireAuth())
            .use(accessRequired(Node.can('read')))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.listAllocations(input.query ?? {})
            })
    }

    @Implement(nodesContract.listMyAllocations)
    listMyAllocations() {
        return procedure(nodesContract.listMyAllocations)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const fleet = yield* FleetService
                return yield* fleet.listMyAllocations(context.auth.user.id)
            })
    }

    @Implement(nodesContract.checkMyAdmission)
    checkMyAdmission() {
        return procedure(nodesContract.checkMyAdmission)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                const result = yield* fleet.checkMyAdmission(input)
                return { status: 201 as const, headers: {}, body: result }
            })
    }

    @Implement(nodesContract.createMyAdmissionRequest)
    createMyAdmissionRequest() {
        return procedure(nodesContract.createMyAdmissionRequest)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const fleet = yield* FleetService
                const result = yield* fleet.createMyAdmissionRequest(
                    context.auth.user.id,
                    input
                )
                return { status: 201 as const, headers: {}, body: result }
            })
    }

    @Implement(nodesContract.listMyAdmissionRequests)
    listMyAdmissionRequests() {
        return procedure(nodesContract.listMyAdmissionRequests)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const fleet = yield* FleetService
                return yield* fleet.listMyAdmissionRequests(
                    context.auth.user.id,
                    input.query ?? {}
                )
            })
    }

    @Implement(nodesContract.upsertAllocation)
    upsertAllocation() {
        return procedure(nodesContract.upsertAllocation)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(FLEET_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                const result = yield* fleet.upsertAllocation(input)
                return { status: 201 as const, headers: {}, body: result }
            })
    }

    @Implement(nodesContract.deleteAllocation)
    deleteAllocation() {
        return procedure(nodesContract.deleteAllocation)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(FLEET_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                const result = yield* fleet.deleteAllocation(input)
                return { status: 201 as const, headers: {}, body: result }
            })
    }

    @Implement(nodesContract.listAdmissionRequests)
    listAdmissionRequests() {
        return procedure(nodesContract.listAdmissionRequests)
            .use(requireAuth())
            .use(accessRequired(Node.can('read')))
            .use(requirePlatformRole(FLEET_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.listAdmissionRequests(input.query ?? {})
            })
    }

    /**
     * Preview first: the consequences and the single-use confirm token. The
     * token is persisted (hashed) with the snapshot, so apply can prove the
     * operator confirmed THIS preview; nothing about the node changes here.
     */
    @Implement(nodesContract.previewNodeLifecycle)
    previewNodeLifecycle() {
        return procedure(nodesContract.previewNodeLifecycle)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(FLEET_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const lifecycle = yield* NodeLifecycleService
                const result = yield* lifecycle.previewNodeLifecycle(input)
                return { status: 201 as const, headers: {}, body: result }
            })
    }

    /** Apply a previewed action with its confirm token; the actor is recorded. */
    @Implement(nodesContract.applyNodeLifecycle)
    applyNodeLifecycle() {
        return procedure(nodesContract.applyNodeLifecycle)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(FLEET_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const lifecycle = yield* NodeLifecycleService
                const result = yield* lifecycle.applyNodeLifecycle(
                    context.auth.user.id,
                    input
                )
                return { status: 201 as const, headers: {}, body: result }
            })
    }

    @Implement(nodesContract.resolveAdmissionRequest)
    resolveAdmissionRequest() {
        return procedure(nodesContract.resolveAdmissionRequest)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(FLEET_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const fleet = yield* FleetService
                const result = yield* fleet.resolveAdmissionRequest({
                    ...input,
                    reviewerUserId: context.auth.user.id,
                })
                return { status: 201 as const, headers: {}, body: result }
            })
    }
}
