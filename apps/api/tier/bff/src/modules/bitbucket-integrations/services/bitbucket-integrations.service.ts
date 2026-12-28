import { Context, Effect } from 'effect'

import {
    bitbucketCodeProviderContract,
    type createBitbucketAppInputSchema,
    type updateBitbucketAppInputSchema,
} from '@deployer/fleet-contracts'

import { BitbucketIntegrationsClientsPort } from '../bitbucket-integrations.clients.port'

import type z from 'zod/v4'

type CreateAccountInput = z.input<typeof createBitbucketAppInputSchema>
type UpdateAccountInput = z.input<typeof updateBitbucketAppInputSchema>

/** The page query the BFF contract and fleet share; one page is one answer. */
type BitbucketPageQuery = {
    readonly accountId?: string | undefined
    readonly page?: number | undefined
    readonly limit?: number | undefined
}

type BitbucketRepoQuery = BitbucketPageQuery & {
    /** Defaults to the account's own workspace in fleet. */
    readonly workspace?: string | undefined
}

/**
 * Bitbucket Cloud accounts and repository browsing.
 *
 * ── WHY THIS IS A PASSTHROUGH ───────────────────────────────────────────────
 * The BFF contract reuses fleet's account and browse schemas, so the shapes the
 * screen reads are already the ones fleet returns. The service forwards the
 * caller's credentials and returns the answer unchanged; the only mapping is
 * the delete result, because the screen contract names the removed row (`{ id }`)
 * while fleet's procedure answers `{ success }`.
 *
 * ── WHY NOTHING IS CAUGHT ───────────────────────────────────────────────────
 * Fleet decides whether the caller may read or change an account and validates
 * the workspace/credential. Its `401`/`403`/`404`/`409`/validation failures are
 * the screen's answer, so they travel through the effect channel untouched.
 */
class BitbucketIntegrationsServiceImpl {
    createAccount(input: CreateAccountInput) {
        return Effect.gen(function* () {
            const clients = yield* BitbucketIntegrationsClientsPort
            const bitbucket = clients.bindEffect(
                'fleet',
                bitbucketCodeProviderContract
            )
            return yield* bitbucket.create(input)
        })
    }

    updateAccount(id: string, input: UpdateAccountInput) {
        return Effect.gen(function* () {
            const clients = yield* BitbucketIntegrationsClientsPort
            const bitbucket = clients.bindEffect(
                'fleet',
                bitbucketCodeProviderContract
            )
            return yield* bitbucket.update({ params: { id }, body: input })
        })
    }

    deleteAccount(id: string) {
        return Effect.gen(function* () {
            const clients = yield* BitbucketIntegrationsClientsPort
            const bitbucket = clients.bindEffect(
                'fleet',
                bitbucketCodeProviderContract
            )
            yield* bitbucket.delete({ params: { id } })
            return { id }
        })
    }

    listWorkspaces(query: BitbucketPageQuery = {}) {
        return Effect.gen(function* () {
            const clients = yield* BitbucketIntegrationsClientsPort
            const bitbucket = clients.bindEffect(
                'fleet',
                bitbucketCodeProviderContract
            )
            return yield* bitbucket.listWorkspaces({ query })
        })
    }

    listRepos(query: BitbucketRepoQuery = {}) {
        return Effect.gen(function* () {
            const clients = yield* BitbucketIntegrationsClientsPort
            const bitbucket = clients.bindEffect(
                'fleet',
                bitbucketCodeProviderContract
            )
            return yield* bitbucket.listRepos({ query })
        })
    }

    listBranches(
        workspace: string,
        repo: string,
        query: BitbucketPageQuery = {}
    ) {
        return Effect.gen(function* () {
            const clients = yield* BitbucketIntegrationsClientsPort
            const bitbucket = clients.bindEffect(
                'fleet',
                bitbucketCodeProviderContract
            )
            return yield* bitbucket.listBranches({
                params: { workspace, repo },
                query,
            })
        })
    }

    listTags(workspace: string, repo: string, query: BitbucketPageQuery = {}) {
        return Effect.gen(function* () {
            const clients = yield* BitbucketIntegrationsClientsPort
            const bitbucket = clients.bindEffect(
                'fleet',
                bitbucketCodeProviderContract
            )
            return yield* bitbucket.listTags({
                params: { workspace, repo },
                query,
            })
        })
    }
}

export type BitbucketIntegrationsServiceShape = BitbucketIntegrationsServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class BitbucketIntegrationsService extends Context.Service<
    BitbucketIntegrationsService,
    BitbucketIntegrationsServiceShape
>()('bff/BitbucketIntegrationsService') {
    static readonly live = BitbucketIntegrationsServiceImpl
}
