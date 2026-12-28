import { Context, Effect } from 'effect'

import type {
    CreateGitProviderConnectionInput,
    GitProviderProbe,
    GitProviderWebhookRegistration,
    ListGitProviderRepositoriesQuery,
    PreviewsBranches,
    PreviewsConnectionList,
    PreviewsConnectionRemoved,
    PreviewsConnectionSaved,
    PreviewsRepositories,
    RegisterGitProviderWebhookInput,
    UpdateGitProviderConnectionInput,
} from '@deployer/bff-contracts/modules/previews'
import { gitProvidersContract } from '@deployer/fleet-contracts/modules/git-providers/index'

import { PreviewsClientsPort } from '../previews.clients.port'

/**
 * Git-provider connections for `/settings/integrations/git` and `/previews`.
 *
 * ── WHY THIS MODULE HOLDS NO RULE ───────────────────────────────────────────
 * Fleet owns the connection: which credential fields a provider/auth pair
 * needs, whether a probe is authorized, what a connection may read and what a
 * webhook registration must look like are all its. This service calls the
 * fleet's `gitProviders.connections` procedures and passes the inputs through
 * unchanged, so a refusal reaches the person with fleet's own sentence.
 *
 * ── WHY A WRITE ANSWERS THE PROBE ───────────────────────────────────────────
 * Create and update run a probe by design; the answer carries both the saved
 * row and what the probe proved, so the table redraws the new status without a
 * second read that could race the write.
 */
class GitConnectionsServiceImpl {
    list() {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const connections = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).connections
            const answer = yield* connections.list({})
            const view: PreviewsConnectionList = {
                connections: answer.connections,
            }
            return view
        })
    }

    get(id: string) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const connections = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).connections
            return yield* connections.get({ params: { id } })
        })
    }

    create(input: CreateGitProviderConnectionInput) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const connections = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).connections
            const answer = yield* connections.create(input)
            const saved: PreviewsConnectionSaved = {
                connection: answer.connection,
                probe: answer.probe,
            }
            return saved
        })
    }

    update(id: string, body: UpdateGitProviderConnectionInput) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const connections = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).connections
            const answer = yield* connections.update({
                params: { id },
                body,
            })
            const saved: PreviewsConnectionSaved = {
                connection: answer.connection,
                probe: answer.probe,
            }
            return saved
        })
    }

    /** A probe is an answer, not an exception: a refused credential is stored as such. */
    probe(id: string) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const connections = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).connections
            const answer: GitProviderProbe = yield* connections.probe({
                params: { id },
            })
            return answer
        })
    }

    remove(id: string, body: { confirm: true }) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const connections = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).connections
            const answer = yield* connections.remove({
                params: { id },
                body,
            })
            const removed: PreviewsConnectionRemoved = {
                id: answer.id,
                removed: answer.removed,
                alreadyGone: answer.alreadyGone,
            }
            return removed
        })
    }

    repositories(id: string, query: ListGitProviderRepositoriesQuery) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const connections = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).connections
            const answer = yield* connections.repositories({
                params: { id },
                query,
            })
            const view: PreviewsRepositories = {
                repositories: answer.repositories,
                truncated: answer.truncated,
            }
            return view
        })
    }

    branches(id: string, owner: string, repository: string) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const connections = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).connections
            const answer = yield* connections.branches({
                params: { id, owner, repository },
            })
            const view: PreviewsBranches = { branches: answer.branches }
            return view
        })
    }

    registerWebhook(id: string, body: RegisterGitProviderWebhookInput) {
        return Effect.gen(function* () {
            const clients = yield* PreviewsClientsPort
            const connections = clients.bindEffect(
                'fleet',
                gitProvidersContract
            ).connections
            const answer: GitProviderWebhookRegistration =
                yield* connections.registerWebhook({
                    params: { id },
                    body,
                })
            return answer
        })
    }
}

export type GitConnectionsServiceShape = GitConnectionsServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class GitConnectionsService extends Context.Service<
    GitConnectionsService,
    GitConnectionsServiceShape
>()('bff/GitConnectionsService') {
    static readonly live = GitConnectionsServiceImpl
}
