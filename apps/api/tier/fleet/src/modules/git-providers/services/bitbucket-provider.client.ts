import { Effect } from 'effect'

import {
    asRecord,
    type GitProviderApiError,
    GitProviderApiError as ApiError,
    type GitProviderBranch,
    type GitProviderConnectionSecrets,
    type GitProviderProbeResult,
    type GitProviderRepository,
    type GitProviderStatusInput,
    type GitProviderStatusResult,
    type GitProviderWebhookRegistration,
    gitProviderRequest,
    toGitProviderApiError,
    idField,
    splitRepositoryFullName,
    stringField,
} from './git-provider.types'

const PROVIDER = 'bitbucket'
const DEFAULT_BASE_URL = 'https://api.bitbucket.org/2.0'
const PAGE_SIZE = 100

type BitbucketAuth =
    | {
          readonly kind: 'basic'
          readonly username: string
          readonly password: string
      }
    | { readonly kind: 'bearer'; readonly token: string }

/**
 * Bitbucket Cloud authenticates two ways: an app password is HTTP Basic with
 * the Bitbucket username, an access token is a Bearer credential. Both travel
 * in the `Authorization` header only.
 */
function authFor(
    connection: GitProviderConnectionSecrets
): Effect.Effect<BitbucketAuth, GitProviderApiError> {
    const token = connection.accessToken
    if (token === null || token.length === 0) {
        return Effect.fail(
            new ApiError(
                'unauthorized',
                'the Bitbucket connection has no access token',
                PROVIDER
            )
        )
    }
    if (connection.authKind === 'app_password') {
        const username = connection.username
        if (username === null || username.length === 0) {
            return Effect.fail(
                new ApiError(
                    'unauthorized',
                    'a Bitbucket app password needs its username',
                    PROVIDER
                )
            )
        }
        return Effect.succeed({ kind: 'basic', username, password: token })
    }
    return Effect.succeed({ kind: 'bearer', token })
}

function authHeader(auth: BitbucketAuth): Record<string, string> {
    if (auth.kind === 'bearer') {
        return { authorization: `Bearer ${auth.token}` }
    }
    const encoded = Buffer.from(
        `${auth.username}:${auth.password}`,
        'utf8'
    ).toString('base64')
    return { authorization: `Basic ${encoded}` }
}

function workspaceOf(
    connection: GitProviderConnectionSecrets
): Effect.Effect<string, GitProviderApiError> {
    const workspace = connection.accountLogin
    if (workspace === null || workspace.length === 0) {
        return Effect.fail(
            new ApiError(
                'invalid',
                'the Bitbucket connection has no workspace (probe it first)',
                PROVIDER
            )
        )
    }
    return Effect.succeed(workspace)
}

const toRepository = (item: unknown): GitProviderRepository | null => {
    const record = asRecord(item)
    if (record === null) return null
    const fullName = stringField(record, 'full_name')
    if (fullName === null) return null
    const id = idField(record, 'uuid')
    const links = asRecord(record.links)
    const html = links === null ? null : asRecord(links.html)
    return {
        id: id ?? fullName,
        owner: fullName.slice(0, Math.max(0, fullName.lastIndexOf('/'))),
        name: stringField(record, 'name') ?? fullName,
        fullName,
        url:
            (html === null ? null : stringField(html, 'href')) ??
            `https://bitbucket.org/${fullName}`,
        private: record.is_private !== false,
        defaultBranch:
            stringField(asRecord(record.mainbranch) ?? {}, 'name') ?? 'main',
        description: stringField(record, 'description'),
        updatedAt: stringField(record, 'updated_on'),
    }
}

/**
 * Bitbucket Cloud REST 2.0.
 *
 * Statuses are keyed by `(commit, key)`: re-posting the same key updates the
 * build status, so the platform can walk a preview through
 * INPROGRESS → SUCCESSFUL/FAILED without carrying an id.
 */
export class BitbucketProviderClient {
    constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

    probe(
        connection: GitProviderConnectionSecrets
    ): Effect.Effect<GitProviderProbeResult, GitProviderApiError> {
        return Effect.gen({ self: this }, function* () {
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const auth = yield* authFor(connection)
            const workspace = connection.accountLogin
            // A workspace-scoped access token has no `/user` answer; a
            // workspace probe is the equivalent proof.
            const url =
                connection.authKind === 'token' &&
                workspace !== null &&
                workspace.length > 0
                    ? `${base}/workspaces/${encodeURIComponent(workspace)}`
                    : `${base}/user`
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url,
                        headers: authHeader(auth),
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const record = asRecord(body) ?? {}
            const login =
                stringField(record, 'username') ??
                stringField(record, 'slug') ??
                stringField(record, 'display_name') ??
                workspace
            return {
                status: 'connected' as const,
                detail: null,
                accountLogin: login,
                capabilities: {
                    repositoryRead: true,
                    branchRead: true,
                    webhookRegistration: true,
                    statusWrite: true,
                    checkRuns: false,
                },
            }
        })
    }

    listRepositories(
        connection: GitProviderConnectionSecrets,
        page = 1
    ): Effect.Effect<
        { repositories: GitProviderRepository[]; truncated: boolean },
        GitProviderApiError
    > {
        return Effect.gen({ self: this }, function* () {
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const auth = yield* authFor(connection)
            const workspace = yield* workspaceOf(connection)
            const pageNumber = Math.max(1, page)
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/repositories/${encodeURIComponent(workspace)}?pagelen=${String(PAGE_SIZE)}&page=${String(pageNumber)}&sort=-updated_on`,
                        headers: authHeader(auth),
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const record = asRecord(body) ?? {}
            const values = Array.isArray(record.values) ? record.values : []
            const repositories = values
                .map(toRepository)
                .filter(
                    (entry): entry is GitProviderRepository => entry !== null
                )
            return {
                repositories,
                truncated:
                    stringField(record, 'next') !== null ||
                    repositories.length >= PAGE_SIZE,
            }
        })
    }

    listBranches(
        connection: GitProviderConnectionSecrets,
        owner: string,
        repository: string
    ): Effect.Effect<GitProviderBranch[], GitProviderApiError> {
        return Effect.gen({ self: this }, function* () {
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const auth = yield* authFor(connection)
            const workspace = yield* workspaceOf(connection)
            const relative = `${encodeURIComponent(workspace)}/${encodeURIComponent(repository)}`
            const info = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/repositories/${relative}`,
                        headers: authHeader(auth),
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const defaultBranch = stringField(
                asRecord(asRecord(info)?.mainbranch) ?? {},
                'name'
            )
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/repositories/${relative}/refs/branches?pagelen=${String(PAGE_SIZE)}`,
                        headers: authHeader(auth),
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const record = asRecord(body) ?? {}
            const values = Array.isArray(record.values) ? record.values : []
            return values.map((item) => {
                const record = asRecord(item) ?? {}
                const name = stringField(record, 'name') ?? ''
                return {
                    name,
                    commitSha: stringField(
                        asRecord(record.target) ?? {},
                        'hash'
                    ),
                    isDefault: defaultBranch !== null && name === defaultBranch,
                }
            })
        })
    }

    registerWebhook(
        connection: GitProviderConnectionSecrets,
        repositoryFullName: string,
        webhookUrl: string
    ): Effect.Effect<GitProviderWebhookRegistration, GitProviderApiError> {
        return Effect.gen({ self: this }, function* () {
            const parsed = splitRepositoryFullName(repositoryFullName)
            if (parsed === null) {
                return yield* Effect.fail(
                    new ApiError(
                        'invalid',
                        `'${repositoryFullName}' is not an owner/repository pair`,
                        PROVIDER
                    )
                )
            }
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const auth = yield* authFor(connection)
            const workspace = yield* workspaceOf(connection)
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'POST',
                        url: `${base}/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(parsed.repository)}/hooks`,
                        headers: authHeader(auth),
                        body: {
                            description: 'Deployer pull-request previews',
                            url: webhookUrl,
                            active: true,
                            secret: connection.webhookSecret ?? '',
                            events: [
                                'repo:push',
                                'pullrequest:created',
                                'pullrequest:updated',
                                'pullrequest:fulfilled',
                                'pullrequest:rejected',
                            ],
                        },
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const record = asRecord(body) ?? {}
            return {
                registered: true,
                webhookId: idField(record, 'uuid'),
                url: webhookUrl,
                reason: null,
            }
        })
    }

    removeWebhook(
        connection: GitProviderConnectionSecrets,
        repositoryFullName: string,
        webhookId: string
    ): Effect.Effect<void, GitProviderApiError> {
        return Effect.gen({ self: this }, function* () {
            const parsed = splitRepositoryFullName(repositoryFullName)
            if (parsed === null) {
                return yield* Effect.fail(
                    new ApiError(
                        'invalid',
                        `'${repositoryFullName}' is not an owner/repository pair`,
                        PROVIDER
                    )
                )
            }
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const auth = yield* authFor(connection)
            const workspace = yield* workspaceOf(connection)
            yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'DELETE',
                        url: `${base}/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(parsed.repository)}/hooks/${encodeURIComponent(webhookId)}`,
                        headers: authHeader(auth),
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            }).pipe(
                Effect.catchIf(
                    (error) =>
                        error instanceof ApiError && error.kind === 'not_found',
                    () => Effect.void
                )
            )
        })
    }

    postStatus(
        connection: GitProviderConnectionSecrets,
        input: GitProviderStatusInput
    ): Effect.Effect<GitProviderStatusResult, GitProviderApiError> {
        return Effect.gen({ self: this }, function* () {
            const parsed = splitRepositoryFullName(input.repositoryFullName)
            if (parsed === null) {
                return yield* Effect.fail(
                    new ApiError(
                        'invalid',
                        `'${input.repositoryFullName}' is not an owner/repository pair`,
                        PROVIDER
                    )
                )
            }
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const auth = yield* authFor(connection)
            const workspace = yield* workspaceOf(connection)
            const state =
                input.state === 'success'
                    ? 'SUCCESSFUL'
                    : input.state === 'failure' || input.state === 'error'
                      ? 'FAILED'
                      : 'INPROGRESS'
            yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'POST',
                        url: `${base}/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(parsed.repository)}/commit/${encodeURIComponent(input.commitSha)}/statuses/build`,
                        headers: authHeader(auth),
                        body: {
                            key: input.context,
                            state,
                            name: input.context,
                            description: input.description,
                            ...(input.targetUrl === null
                                ? {}
                                : { url: input.targetUrl }),
                        },
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            return { externalId: null, providerSupportsUpdate: true }
        })
    }
}
