import { Context, Effect } from 'effect'

import {
    FleetInvalid,
    FleetNotFound,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import {
    BitbucketApiClient,
    BitbucketApiError,
    bitbucketApiAuth,
    type BitbucketAccountCredentials,
    type BitbucketBranchView,
    type BitbucketPage,
    type BitbucketRepositoryView,
    type BitbucketTagView,
    type BitbucketWorkspaceView,
} from './bitbucket-api.client'

/** A page as the contract exposes it. */
export type BitbucketBrowsingPage<T> = {
    items: T[]
    page: number
    limit: number
    nextPage: number | null
    truncated: boolean
}

export type BitbucketApiShape = {
    /** `GET /2.0/workspaces/{workspace}`: proves the workspace and credential work. */
    readonly validateAccount: (input: {
        workspace: string
        username: string | null
        authType: string
        accessToken: string
    }) => Effect.Effect<
        { workspace: string; workspaceName: string; username: string | null },
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
    readonly listWorkspaces: (input: {
        account: BitbucketAccountCredentials
        page?: number
        limit?: number
    }) => Effect.Effect<
        BitbucketBrowsingPage<BitbucketWorkspaceView>,
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
    readonly listRepositories: (input: {
        account: BitbucketAccountCredentials
        workspace?: string
        page?: number
        limit?: number
    }) => Effect.Effect<
        BitbucketBrowsingPage<BitbucketRepositoryView>,
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
    readonly listBranches: (input: {
        account: BitbucketAccountCredentials
        workspace: string
        repo: string
        defaultBranch?: string | null
        page?: number
        limit?: number
    }) => Effect.Effect<
        BitbucketBrowsingPage<BitbucketBranchView>,
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
    readonly listTags: (input: {
        account: BitbucketAccountCredentials
        workspace: string
        repo: string
        page?: number
        limit?: number
    }) => Effect.Effect<
        BitbucketBrowsingPage<BitbucketTagView>,
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
    /**
     * The files a push touched. Fleet attaches them to the relayed payload so the
     * runtime's push source can apply the same watch-path policy as GitHub/GitLab.
     */
    readonly changedFiles: (input: {
        account: BitbucketAccountCredentials
        workspace: string
        repo: string
        from: string
        to: string
    }) => Effect.Effect<
        { files: string[]; truncated: boolean },
        FleetInvalid | FleetNotFound | FleetUpstreamFailed
    >
}

function clientOf(account: BitbucketAccountCredentials): BitbucketApiClient {
    return new BitbucketApiClient({ auth: bitbucketApiAuth(account) })
}

/** Map the client's typed failure to the fleet error the `.effect()` boundary answers with. */
export function bitbucketFailure(
    error: unknown
): FleetInvalid | FleetNotFound | FleetUpstreamFailed {
    if (error instanceof BitbucketApiError) {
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
                : 'Bitbucket could not be reached.',
    })
}

function pageOf<T>(page: BitbucketPage<T>): BitbucketBrowsingPage<T> {
    return {
        items: page.items,
        page: page.page,
        limit: page.limit,
        nextPage: page.nextPage,
        truncated: page.truncated,
    }
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class BitbucketApi extends Context.Service<
    BitbucketApi,
    BitbucketApiShape
>()('fleet/BitbucketApi') {
    static readonly live = class BitbucketApiImpl implements BitbucketApiShape {
        validateAccount(input: {
            workspace: string
            username: string | null
            authType: string
            accessToken: string
        }): ReturnType<BitbucketApiShape['validateAccount']> {
            return Effect.tryPromise({
                try: async () => {
                    const account: BitbucketAccountCredentials = {
                        workspace: input.workspace,
                        username: input.username,
                        authType: input.authType,
                        accessToken: input.accessToken,
                    }
                    const workspace = await clientOf(account).getWorkspace(
                        input.workspace
                    )
                    return {
                        workspace: workspace.slug,
                        workspaceName: workspace.name,
                        username: input.username,
                    }
                },
                catch: bitbucketFailure,
            })
        }

        listWorkspaces(input: {
            account: BitbucketAccountCredentials
            page?: number
            limit?: number
        }): ReturnType<BitbucketApiShape['listWorkspaces']> {
            return Effect.tryPromise({
                try: () =>
                    clientOf(input.account).listWorkspaces({
                        ...(input.page === undefined
                            ? {}
                            : { page: input.page }),
                        ...(input.limit === undefined
                            ? {}
                            : { limit: input.limit }),
                    }),
                catch: bitbucketFailure,
            }).pipe(Effect.map(pageOf))
        }

        listRepositories(input: {
            account: BitbucketAccountCredentials
            workspace?: string
            page?: number
            limit?: number
        }): ReturnType<BitbucketApiShape['listRepositories']> {
            return Effect.tryPromise({
                try: () =>
                    clientOf(input.account).listRepositories(
                        input.workspace ?? input.account.workspace,
                        {
                            ...(input.page === undefined
                                ? {}
                                : { page: input.page }),
                            ...(input.limit === undefined
                                ? {}
                                : { limit: input.limit }),
                        }
                    ),
                catch: bitbucketFailure,
            }).pipe(Effect.map(pageOf))
        }

        listBranches(input: {
            account: BitbucketAccountCredentials
            workspace: string
            repo: string
            defaultBranch?: string | null
            page?: number
            limit?: number
        }): ReturnType<BitbucketApiShape['listBranches']> {
            return Effect.tryPromise({
                try: () =>
                    clientOf(input.account).listBranches(
                        input.workspace,
                        input.repo,
                        {
                            ...(input.defaultBranch === undefined
                                ? {}
                                : { defaultBranch: input.defaultBranch }),
                            ...(input.page === undefined
                                ? {}
                                : { page: input.page }),
                            ...(input.limit === undefined
                                ? {}
                                : { limit: input.limit }),
                        }
                    ),
                catch: bitbucketFailure,
            }).pipe(Effect.map(pageOf))
        }

        listTags(input: {
            account: BitbucketAccountCredentials
            workspace: string
            repo: string
            page?: number
            limit?: number
        }): ReturnType<BitbucketApiShape['listTags']> {
            return Effect.tryPromise({
                try: () =>
                    clientOf(input.account).listTags(
                        input.workspace,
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
                catch: bitbucketFailure,
            }).pipe(Effect.map(pageOf))
        }

        changedFiles(input: {
            account: BitbucketAccountCredentials
            workspace: string
            repo: string
            from: string
            to: string
        }): ReturnType<BitbucketApiShape['changedFiles']> {
            return Effect.tryPromise({
                try: () =>
                    clientOf(input.account).listChangedFiles(
                        input.workspace,
                        input.repo,
                        input.from,
                        input.to
                    ),
                catch: bitbucketFailure,
            })
        }
    }
}
