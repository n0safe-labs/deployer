import { Context, Effect } from 'effect'

import type {
    ListPullRequestPreviewsQuery,
    PreviewsList,
    PreviewsRemoved,
    PullRequestPreview,
} from '@deployer/bff-contracts/modules/previews'
import { gitProvidersContract } from '@deployer/fleet-contracts/modules/git-providers/index'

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
            const clients = yield* PreviewsClientsPort
            const previews = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).previews
            const answer = yield* previews.list({ query })
            const view: PreviewsList = { previews: answer.previews }
            return view
        })
    }

    get(id: string) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const previews = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).previews
            const answer: PullRequestPreview = yield* previews.get({
                params: { id },
            })
            return answer
        })
    }

    remove(id: string, body: { reason?: string | undefined }) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const previews = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).previews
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
}

export type PreviewsServiceShape = PreviewsServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class PreviewsService extends Context.Service<
    PreviewsService,
    PreviewsServiceShape
>()('bff/PreviewsService') {
    static readonly live = PreviewsServiceImpl
}
