import { Context, Effect } from 'effect'

import {
    FleetInvalid,
    FleetNotFound,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import {
    GiteaApiClient,
    GiteaApiError,
    type GiteaBranchView,
    type GiteaPage,
    type GiteaRepositoryView,
    type GiteaTagView,
} from './gitea-api.client'

/** A page as the contract exposes it. */
export type GiteaBrowsingPage<T> = {
    items: T[]
    page: number
    limit: number
    nextPage: number | null
    truncated: boolean
}

export type GiteaApiShape = {
    /** `GET /api/v1/user`: proves the URL and token work and records the login. */
    readonly validateAccount: (input: {
        url: string
        accessToken: string
    }) => Effect.Effect<
        { login: string },
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
    readonly listRepositories: (input: {
        url: string
        accessToken: string
        page?: number
        limit?: number
    }) => Effect.Effect<
        GiteaBrowsingPage<GiteaRepositoryView>,
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
    readonly listBranches: (input: {
        url: string
        accessToken: string
        owner: string
        repo: string
        page?: number
        limit?: number
    }) => Effect.Effect<
        GiteaBrowsingPage<GiteaBranchView>,
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
    readonly listTags: (input: {
        url: string
        accessToken: string
        owner: string
        repo: string
        page?: number
        limit?: number
    }) => Effect.Effect<
        GiteaBrowsingPage<GiteaTagView>,
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
}

function clientOf(url: string, accessToken: string): GiteaApiClient {
    return new GiteaApiClient({ instanceUrl: url, token: accessToken })
}

/** Map the client's typed failure to the fleet error the `.effect()` boundary answers with. */
export function giteaFailure(
    error: unknown
): FleetInvalid | FleetNotFound | FleetUpstreamFailed {
    if (error instanceof GiteaApiError) {
        switch (error.kind) {
            case 'not_found':
                return new FleetNotFound({ reason: error.message })
            case 'unavailable':
                return new FleetUpstreamFailed({ reason: error.message })
            case 'unauthorized':
            case 'invalid':
            default:
                return new FleetInvalid({ reason: error.message })
        }
    }
    return new FleetUpstreamFailed({
        reason:
            error instanceof Error
                ? error.message
                : 'Gitea could not be reached.',
    })
}

function pageOf<T>(page: GiteaPage<T>): GiteaBrowsingPage<T> {
    return {
        items: page.items,
        page: page.page,
        limit: page.limit,
        nextPage: page.nextPage,
        truncated: page.truncated,
    }
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class GiteaApi extends Context.Service<GiteaApi, GiteaApiShape>()(
    'fleet/GiteaApi'
) {
    static readonly live = class GiteaApiImpl implements GiteaApiShape {
        validateAccount(input: {
            url: string
            accessToken: string
        }): ReturnType<GiteaApiShape['validateAccount']> {
            return Effect.tryPromise({
                try: () =>
                    clientOf(
                        input.url,
                        input.accessToken
                    ).getAuthenticatedUser(),
                catch: giteaFailure,
            })
        }

        listRepositories(input: {
            url: string
            accessToken: string
            page?: number
            limit?: number
        }): ReturnType<GiteaApiShape['listRepositories']> {
            return Effect.tryPromise({
                try: () =>
                    clientOf(input.url, input.accessToken).listRepositories({
                        ...(input.page === undefined
                            ? {}
                            : { page: input.page }),
                        ...(input.limit === undefined
                            ? {}
                            : { limit: input.limit }),
                    }),
                catch: giteaFailure,
            }).pipe(Effect.map(pageOf))
        }

        listBranches(input: {
            url: string
            accessToken: string
            owner: string
            repo: string
            page?: number
            limit?: number
        }): ReturnType<GiteaApiShape['listBranches']> {
            return Effect.tryPromise({
                try: () =>
                    clientOf(input.url, input.accessToken).listBranches(
                        input.owner,
                        input.repo,
                        {
                            ...(input.page === undefined
                                ? {}
                                : { page: input.page }),
                            ...(input.limit === undefined
                                ? {}
                                : { limit: input.limit }),
                        }
                    ),
                catch: giteaFailure,
            }).pipe(Effect.map(pageOf))
        }

        listTags(input: {
            url: string
            accessToken: string
            owner: string
            repo: string
            page?: number
            limit?: number
        }): ReturnType<GiteaApiShape['listTags']> {
            return Effect.tryPromise({
                try: () =>
                    clientOf(input.url, input.accessToken).listTags(
                        input.owner,
                        input.repo,
                        {
                            ...(input.page === undefined
                                ? {}
                                : { page: input.page }),
                            ...(input.limit === undefined
                                ? {}
                                : { limit: input.limit }),
                        }
                    ),
                catch: giteaFailure,
            }).pipe(Effect.map(pageOf))
        }
    }
}
