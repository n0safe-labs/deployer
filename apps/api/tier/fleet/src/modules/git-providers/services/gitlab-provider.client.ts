import { Effect } from 'effect'

import {
    asRecord,
    booleanField,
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

const PROVIDER = 'gitlab'
const DEFAULT_BASE_URL = 'https://gitlab.com'
const PAGE_SIZE = 100

const requireToken = (
    connection: GitProviderConnectionSecrets
): Effect.Effect<string, GitProviderApiError> => {
    const token = connection.accessToken
    if (token === null || token.length === 0) {
        return Effect.fail(
            new ApiError(
                'unauthorized',
                'the GitLab connection has no access token',
                PROVIDER
            )
        )
    }
    return Effect.succeed(token)
}

const encodedProject = (owner: string, repository: string): string =>
    encodeURIComponent(`${owner}/${repository}`)

const toRepository = (item: unknown): GitProviderRepository | null => {
    const record = asRecord(item)
    if (record === null) return null
    const fullName = stringField(record, 'path_with_namespace')
    if (fullName === null) return null
    const id = idField(record, 'id')
    return {
        id: id ?? fullName,
        owner: fullName.slice(0, Math.max(0, fullName.lastIndexOf('/'))),
        name: stringField(record, 'name') ?? fullName,
        fullName,
        url:
            stringField(record, 'web_url') ?? `${DEFAULT_BASE_URL}/${fullName}`,
        private: stringField(record, 'visibility') !== 'public',
        defaultBranch: stringField(record, 'default_branch') ?? 'main',
        description: stringField(record, 'description'),
        updatedAt:
            stringField(record, 'last_activity_at') ??
            stringField(record, 'updated_at'),
    }
}

/**
 * GitLab over its REST v4 API.
 *
 * A GitLab account is an instance URL plus a token; the token travels only in
 * the `PRIVATE-TOKEN` header. Commit statuses are keyed by `(sha, name)`, so a
 * later write with the same context updates the check instead of adding one —
 * there is no id to carry.
 */
export class GitLabProviderClient {
    constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

    probe(
        connection: GitProviderConnectionSecrets
    ): Effect.Effect<GitProviderProbeResult, GitProviderApiError> {
        return Effect.gen({ self: this }, function* () {
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const token = yield* requireToken(connection)
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/api/v4/user`,
                        headers: { 'private-token': token },
                    }),
                catch: (cause) => toGitProviderApiError(cause, PROVIDER),
            })
            const login =
                stringField(asRecord(body) ?? {}, 'username') ??
                stringField(asRecord(body) ?? {}, 'name')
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
            const token = yield* requireToken(connection)
            const pageNumber = Math.max(1, page)
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/api/v4/projects?membership=true&per_page=${String(PAGE_SIZE)}&page=${String(pageNumber)}&order_by=last_activity_at`,
                        headers: { 'private-token': token },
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
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const token = yield* requireToken(connection)
            const project = encodedProject(owner, repository)
            const info = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/api/v4/projects/${project}`,
                        headers: { 'private-token': token },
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
                        url: `${base}/api/v4/projects/${project}/repository/branches?per_page=${String(PAGE_SIZE)}`,
                        headers: { 'private-token': token },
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
                    isDefault:
                        booleanField(record, 'default') ||
                        (defaultBranch !== null && name === defaultBranch),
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
            const token = yield* requireToken(connection)
            const project = encodedProject(parsed.owner, parsed.repository)
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'POST',
                        url: `${base}/api/v4/projects/${project}/hooks`,
                        headers: { 'private-token': token },
                        body: {
                            url: webhookUrl,
                            token: connection.webhookSecret ?? '',
                            push_events: true,
                            merge_requests_events: true,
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
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const token = yield* requireToken(connection)
            const project = encodedProject(parsed.owner, parsed.repository)
            yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'DELETE',
                        url: `${base}/api/v4/projects/${project}/hooks/${encodeURIComponent(webhookId)}`,
                        headers: { 'private-token': token },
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
            const token = yield* requireToken(connection)
            const project = encodedProject(parsed.owner, parsed.repository)
            const state =
                input.state === 'queued'
                    ? 'pending'
                    : input.state === 'in_progress'
                      ? 'running'
                      : input.state === 'success'
                        ? 'success'
                        : 'failed'
            yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'POST',
                        url: `${base}/api/v4/projects/${project}/statuses/${encodeURIComponent(input.commitSha)}`,
                        headers: { 'private-token': token },
                        body: {
                            state,
                            name: input.context,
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
