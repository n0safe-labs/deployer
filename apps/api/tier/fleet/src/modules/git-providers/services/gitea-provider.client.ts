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

const PROVIDER = 'gitea'
const PAGE_SIZE = 50

const requireBase = (
    connection: GitProviderConnectionSecrets
): Effect.Effect<string, GitProviderApiError> => {
    const base = connection.baseUrl
    if (base.length === 0) {
        return Effect.fail(
            new ApiError(
                'invalid',
                'a Gitea connection needs its instance URL',
                PROVIDER
            )
        )
    }
    return Effect.succeed(base.replace(/\/+$/, ''))
}

const requireToken = (
    connection: GitProviderConnectionSecrets
): Effect.Effect<string, GitProviderApiError> => {
    const token = connection.accessToken
    if (token === null || token.length === 0) {
        return Effect.fail(
            new ApiError(
                'unauthorized',
                'the Gitea connection has no access token',
                PROVIDER
            )
        )
    }
    return Effect.succeed(token)
}

const authHeader = (token: string): Record<string, string> => ({
    authorization: `token ${token}`,
})

const repoPath = (owner: string, repository: string): string =>
    `${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`

const toRepository = (item: unknown): GitProviderRepository | null => {
    const record = asRecord(item)
    if (record === null) return null
    const fullName = stringField(record, 'full_name')
    if (fullName === null) return null
    const id = idField(record, 'id')
    const ownerRecord = asRecord(record.owner)
    return {
        id: id ?? fullName,
        owner:
            (ownerRecord ? stringField(ownerRecord, 'login') : null) ??
            fullName.slice(0, Math.max(0, fullName.lastIndexOf('/'))),
        name: stringField(record, 'name') ?? fullName,
        fullName,
        url: stringField(record, 'html_url') ?? `https://${fullName}`,
        private: record.private === true,
        defaultBranch: stringField(record, 'default_branch') ?? 'main',
        description: stringField(record, 'description'),
        updatedAt: stringField(record, 'updated_at'),
    }
}

/**
 * Gitea over its `/api/v1` REST API.
 *
 * Gitea has no App model: an account is the instance URL plus a token, and the
 * token travels only in the `Authorization: token …` header. Commit statuses
 * are keyed by `(sha, context)`, so the same preview context updates in place.
 */
export class GiteaProviderClient {
    constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

    probe(
        connection: GitProviderConnectionSecrets
    ): Effect.Effect<GitProviderProbeResult, GitProviderApiError> {
        return Effect.gen({ self: this }, function* () {
            const base = yield* requireBase(connection)
            const token = yield* requireToken(connection)
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/api/v1/user`,
                        headers: authHeader(token),
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            return {
                status: 'connected' as const,
                detail: null,
                accountLogin: stringField(asRecord(body) ?? {}, 'login'),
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
            const base = yield* requireBase(connection)
            const token = yield* requireToken(connection)
            const pageNumber = Math.max(1, page)
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/api/v1/user/repos?page=${String(pageNumber)}&limit=${String(PAGE_SIZE)}`,
                        headers: authHeader(token),
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const items = Array.isArray(body) ? body : []
            const repositories = items
                .map(toRepository)
                .filter(
                    (entry): entry is GitProviderRepository => entry !== null
                )
            return {
                repositories,
                truncated: repositories.length >= PAGE_SIZE,
            }
        })
    }

    listBranches(
        connection: GitProviderConnectionSecrets,
        owner: string,
        repository: string
    ): Effect.Effect<GitProviderBranch[], GitProviderApiError> {
        return Effect.gen({ self: this }, function* () {
            const base = yield* requireBase(connection)
            const token = yield* requireToken(connection)
            const info = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/api/v1/repos/${repoPath(owner, repository)}`,
                        headers: authHeader(token),
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const defaultBranch = stringField(
                asRecord(info) ?? {},
                'default_branch'
            )
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/api/v1/repos/${repoPath(owner, repository)}/branches?limit=${String(PAGE_SIZE)}`,
                        headers: authHeader(token),
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const items = Array.isArray(body) ? body : []
            return items.map((item) => {
                const record = asRecord(item) ?? {}
                const name = stringField(record, 'name') ?? ''
                const commit = asRecord(record.commit)
                return {
                    name,
                    commitSha: commit ? stringField(commit, 'id') : null,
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
            const base = yield* requireBase(connection)
            const token = yield* requireToken(connection)
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'POST',
                        url: `${base}/api/v1/repos/${repoPath(parsed.owner, parsed.repository)}/hooks`,
                        headers: authHeader(token),
                        body: {
                            type: 'gitea',
                            active: true,
                            events: ['push', 'pull_request'],
                            config: {
                                url: webhookUrl,
                                content_type: 'json',
                                secret: connection.webhookSecret ?? '',
                            },
                        },
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const record = asRecord(body) ?? {}
            return {
                registered: true,
                webhookId: idField(record, 'id'),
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
            const base = yield* requireBase(connection)
            const token = yield* requireToken(connection)
            yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'DELETE',
                        url: `${base}/api/v1/repos/${repoPath(parsed.owner, parsed.repository)}/hooks/${encodeURIComponent(webhookId)}`,
                        headers: authHeader(token),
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
            const base = yield* requireBase(connection)
            const token = yield* requireToken(connection)
            const state =
                input.state === 'queued'
                    ? 'pending'
                    : input.state === 'in_progress'
                      ? 'running'
                      : input.state
            yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'POST',
                        url: `${base}/api/v1/repos/${repoPath(parsed.owner, parsed.repository)}/statuses/${encodeURIComponent(input.commitSha)}`,
                        headers: authHeader(token),
                        body: {
                            state,
                            context: input.context,
                            description: input.description,
                            ...(input.targetUrl === null
                                ? {}
                                : { target_url: input.targetUrl }),
                        },
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            return { externalId: null, providerSupportsUpdate: true }
        })
    }
}
