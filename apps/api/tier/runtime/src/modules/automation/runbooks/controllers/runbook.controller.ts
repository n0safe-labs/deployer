import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runbookApproveContract,
    runbookCancelContract,
    runbookCreateContract,
    runbookDeleteContract,
    runbookGetContract,
    runbookGetRunContract,
    runbookListActionsContract,
    runbookListContract,
    runbookListRunsContract,
    runbookRejectContract,
    runbookReplaceActionsContract,
    runbookSystemDispatchContract,
    runbookSystemTriggerContract,
    runbookTriggerContract,
    runbookUpdateContract,
} from '@deployer/runtime-contracts/modules/automation'
import {
    requireAuth,
    requirePlatformRole,
    requireSystemActor,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RUNBOOK_PLATFORM_ROLES } from '../runbook.rules'
import { RunbookService } from '../services/runbook/runbook.service'

/**
 * Project membership is decided beside the data (`SEC-010`): this service cannot
 * see the project tier's collaborator rows, so every handler delegates the
 * service/project check to `RunbookService`.
 */
const SCOPE_REASON =
    'the runbooks service resolves the runbook\u2019s service or project and asserts the caller\u2019s project role before acting'

/** A peer call is authenticated by its signed system-actor claim; there is no session. */
const PEER_REASON =
    'the peer signs the system-actor claim that authenticates the call; the handler resolves the runbook it triggers'

@Controller()
export class RunbookController {
    @Implement(runbookListContract)
    list() {
        return procedure(runbookListContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                return {
                    data: yield* runbooks.list({
                        ...(input.query.projectId === undefined
                            ? {}
                            : { projectId: input.query.projectId }),
                        ...(input.query.serviceId === undefined
                            ? {}
                            : { serviceId: input.query.serviceId }),
                        ...(input.query.triggerKind === undefined
                            ? {}
                            : { triggerKind: input.query.triggerKind }),
                        limit: input.query.limit,
                        requesterId: callerId(context),
                    }),
                }
            })
    }

    @Implement(runbookGetContract)
    get() {
        return procedure(runbookGetContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                return yield* runbooks.get({
                    id: input.params.id,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(runbookCreateContract)
    create() {
        return procedure(runbookCreateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                return yield* runbooks.create({
                    body: input,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(runbookUpdateContract)
    update() {
        return procedure(runbookUpdateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                return yield* runbooks.update({
                    id: input.params.id,
                    body: input.body,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(runbookDeleteContract)
    delete() {
        return procedure(runbookDeleteContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                yield* runbooks.remove({
                    id: input.params.id,
                    requesterId: callerId(context),
                })
                return { deleted: true as const }
            })
    }

    @Implement(runbookListActionsContract)
    listActions() {
        return procedure(runbookListActionsContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                return {
                    data: yield* runbooks.listActions({
                        id: input.params.id,
                        requesterId: callerId(context),
                    }),
                }
            })
    }

    @Implement(runbookReplaceActionsContract)
    replaceActions() {
        return procedure(runbookReplaceActionsContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                return {
                    data: yield* runbooks.replaceActions({
                        id: input.params.id,
                        actions: input.body.actions,
                        requesterId: callerId(context),
                    }),
                }
            })
    }

    @Implement(runbookTriggerContract)
    trigger() {
        return procedure(runbookTriggerContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                const dryRun = input.body?.dryRun
                return yield* runbooks.trigger({
                    id: input.params.id,
                    requesterId: callerId(context),
                    ...(dryRun === undefined ? {} : { dryRun }),
                })
            })
    }

    /** Fan-out from the signed alert/incident dispatcher; a peer only. */
    @Implement(runbookSystemDispatchContract)
    dispatchSystem() {
        return procedure(runbookSystemDispatchContract)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input }) {
                const runbooks = yield* RunbookService
                return yield* runbooks.dispatchSystem({
                    trigger: input.trigger,
                    dedupeKey: input.dedupeKey,
                    reason: input.reason,
                    ...(input.eventType === undefined
                        ? {}
                        : { eventType: input.eventType }),
                    ...(input.projectId === undefined
                        ? {}
                        : { projectId: input.projectId }),
                    ...(input.serviceId === undefined
                        ? {}
                        : { serviceId: input.serviceId }),
                    ...(input.organizationId === undefined
                        ? {}
                        : { organizationId: input.organizationId }),
                })
            })
    }

    /** Registered before any `/:id` mutation a future route could add; a peer only. */
    @Implement(runbookSystemTriggerContract)
    systemTrigger() {
        return procedure(runbookSystemTriggerContract)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input }) {
                const runbooks = yield* RunbookService
                return yield* runbooks.triggerSystem({
                    id: input.params.id,
                    trigger: input.body.trigger,
                    reason: input.body.reason,
                    ...(input.body.dedupeKey === undefined
                        ? {}
                        : { dedupeKey: input.body.dedupeKey }),
                    ...(input.body.organizationId === undefined
                        ? {}
                        : { organizationId: input.body.organizationId }),
                    ...(input.body.dryRun === undefined
                        ? {}
                        : { dryRun: input.body.dryRun }),
                })
            })
    }

    @Implement(runbookApproveContract)
    approve() {
        return procedure(runbookApproveContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                const comment = input.body?.comment
                return yield* runbooks.approve({
                    id: input.params.id,
                    runId: input.params.runId,
                    requesterId: callerId(context),
                    ...(comment === undefined ? {} : { comment }),
                })
            })
    }

    @Implement(runbookRejectContract)
    reject() {
        return procedure(runbookRejectContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                const comment = input.body?.comment
                return yield* runbooks.reject({
                    id: input.params.id,
                    runId: input.params.runId,
                    requesterId: callerId(context),
                    ...(comment === undefined ? {} : { comment }),
                })
            })
    }

    @Implement(runbookListRunsContract)
    listRuns() {
        return procedure(runbookListRunsContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                return {
                    data: yield* runbooks.listRuns({
                        id: input.params.id,
                        limit: input.query.limit,
                        requesterId: callerId(context),
                    }),
                }
            })
    }

    @Implement(runbookGetRunContract)
    getRun() {
        return procedure(runbookGetRunContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                return yield* runbooks.getRun({
                    id: input.params.id,
                    runId: input.params.runId,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(runbookCancelContract)
    cancel() {
        return procedure(runbookCancelContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...RUNBOOK_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const runbooks = yield* RunbookService
                return yield* runbooks.cancel({
                    id: input.params.id,
                    runId: input.params.runId,
                    requesterId: callerId(context),
                })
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
