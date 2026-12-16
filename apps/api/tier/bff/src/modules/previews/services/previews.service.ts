import { Context, Effect } from 'effect'

import type {
    ExtendPullRequestPreviewInput,
    ListPullRequestPreviewsQuery,
    PreviewApprovalsQuery,
    PreviewOperatorActionsQuery,
    PreviewsList,
    PreviewsRemoved,
    PullRequestPreview,
    RejectPreviewApprovalInput,
    TriggerPullRequestPreviewInput,
    UpsertPreviewDependencyBindingInput,
    UpsertPreviewProtectionBindingInput,
    UpsertPreviewSecretBindingInput,
} from '@deployer/bff-contracts/modules/previews'
import { gitProvidersContract } from '@deployer/fleet-contracts/modules/git-providers/index'
import { previewProtectionBindingsContract } from '@deployer/fleet-contracts/modules/previews/protection'

import { PreviewsClientsPort } from '../previews.clients.port'

/**
 * Pull-request previews for `/previews` and `/previews/:id`.
 *
 * ── WHY THE LIST IS THE SERVER'S, NOT DERIVED HERE ──────────────────────────
 * Fleet joins the preview row to the deployment that backs it and to the status
 * check it published. Those are facts of the preview, not of this screen, so
 * this service forwards the filter and returns the rows unchanged.
 *
 * ── WHY REMOVE REBUILDS THE BODY ────────────────────────────────────────────
 * The BFF contract keeps `reason` optional, while fleet's input requires an
 * explicit literal `confirm: true`. The confirmation is re-asserted here so a
 * future contract change cannot turn a missing confirmation into a silent
 * teardown.
 */
class PreviewsServiceImpl {
    list(query: ListPullRequestPreviewsQuery) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            const answer = yield* previews.list({ query })
            const view: PreviewsList = {
                previews: answer.previews,
                total: answer.total,
                limit: answer.limit,
                offset: answer.offset,
            }
            return view
        })
    }

    get(id: string) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            const answer: PullRequestPreview = yield* previews.get({
                params: { id },
            })
            return answer
        })
    }

    remove(id: string, body: { reason?: string | undefined }) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            const answer = yield* previews.remove({
                params: { id },
                body: {
                    confirm: true,
                    ...(body.reason === undefined
                        ? {}
                        : { reason: body.reason }),
                },
            })
            const removed: PreviewsRemoved = {
                id: answer.id,
                destroyed: answer.destroyed,
                alreadyGone: answer.alreadyGone,
                resourceRemoved: answer.resourceRemoved,
                status: answer.status,
            }
            return removed
        })
    }

    extend(id: string, body: ExtendPullRequestPreviewInput) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.extend({ params: { id }, body })
        })
    }

    retry(id: string) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.retry({ params: { id } })
        })
    }

    redeploy(id: string) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.redeploy({ params: { id } })
        })
    }

    trigger(body: TriggerPullRequestPreviewInput) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.trigger(body)
        })
    }

    approvals(query: PreviewApprovalsQuery) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.approvals({ query })
        })
    }

    approve(approvalId: string) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.approve({
                params: { approvalId },
            })
        })
    }

    reject(approvalId: string, body: RejectPreviewApprovalInput) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.reject({
                params: { approvalId },
                body,
            })
        })
    }

    access(id: string) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.access({ params: { id } })
        })
    }

    secretBindings(serviceId: string) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.secretBindings({ query: { serviceId } })
        })
    }

    upsertSecretBinding(body: UpsertPreviewSecretBindingInput) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.upsertSecretBinding(body)
        })
    }

    removeSecretBinding(id: string) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.removeSecretBinding({
                params: { id },
                body: { confirm: true },
            })
        })
    }

    dependencyBindings(serviceId: string) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.dependencyBindings({
                query: { serviceId },
            })
        })
    }

    upsertDependencyBinding(body: UpsertPreviewDependencyBindingInput) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.upsertDependencyBinding(body)
        })
    }

    removeDependencyBinding(id: string) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.removeDependencyBinding({
                params: { id },
                body: { confirm: true },
            })
        })
    }

    protectionBindings(serviceId: string) {
        return Effect.gen(function* () {
            const bindings = yield* fleetProtectionBindings
            return yield* bindings.list({ query: { serviceId } })
        })
    }

    upsertProtectionBinding(body: UpsertPreviewProtectionBindingInput) {
        return Effect.gen(function* () {
            const bindings = yield* fleetProtectionBindings
            return yield* bindings.upsert(body)
        })
    }

    removeProtectionBinding(id: string) {
        return Effect.gen(function* () {
            const bindings = yield* fleetProtectionBindings
            return yield* bindings.remove({
                params: { id },
                body: { confirm: true },
            })
        })
    }

    actions(id: string, query: PreviewOperatorActionsQuery) {
        return Effect.gen(function* () {
            const previews = yield* fleetPreviews
            return yield* previews.actions({
                params: { id },
                query,
            })
        })
    }
}

const fleetPreviews = Effect.gen(function* () {
    const clients = yield* PreviewsClientsPort
    return clients.effectFor('fleet', gitProvidersContract).previews
})

const fleetProtectionBindings = Effect.gen(function* () {
    const clients = yield* PreviewsClientsPort
    return clients.effectFor('fleet', previewProtectionBindingsContract)
})

export type PreviewsServiceShape = PreviewsServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class PreviewsService extends Context.Service<
    PreviewsService,
    PreviewsServiceShape
>()('bff/PreviewsService') {
    static readonly live = PreviewsServiceImpl
}
