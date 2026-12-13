import { Effect } from 'effect'

import type { GitHubServiceShape } from '@deployer/shared/core/modules/git/github/services/github.service'

import { GitHub, type GitHubShape } from '@/core/ports/github.port'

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
    idField,
    repositoryNameOf,
    splitRepositoryFullName,
    stringField,
} from './git-provider.types'

/**
 * The shared port does not yet expose the installation-token mint; the GitHub
 * adapter needs it and the integration adds it to `GitHubShape` (reported). The
 * intersection keeps the call typed today without widening the port tag.
 */
type GitHubTokenPort = GitHubShape &
    Pick<GitHubServiceShape, 'getInstallationAccessToken'>

const PROVIDER = 'github'
const DEFAULT_BASE_URL = 'https://api.github.com'
const PAGE_SIZE = 100

/** Map a failure from the shared GitHub port onto the provider seam's typed error. */
function portFailure(error: unknown): GitProviderApiError {
    if (error instanceof ApiError) return error
    const kind =
        typeof error === 'object' && error !== null && 'kind' in error
            ? error.kind
            : null
    const message = error instanceof Error ? error.message : 'GitHub API failed'
    if (kind === 'not_found') {
        return new ApiError('not_found', message, PROVIDER)
    }
    if (kind === 'validation') {
        return new ApiError('invalid', message, PROVIDER)
    }
    if (kind === 'unauthorized') {
        return new ApiError('unauthorized', message, PROVIDER)
    }
    return new ApiError('unavailable', message, PROVIDER)
}

const failureToProbe = (
    error: GitProviderApiError
): GitProviderProbeResult => ({
    status: error.kind === 'unauthorized' ? 'unauthorized' : 'error',
    detail: error.message,
    accountLogin: null,
    capabilities: {
        repositoryRead: false,
        branchRead: false,
        webhookRegistration: false,
        statusWrite: false,
        checkRuns: false,
    },
})

/**
 * GitHub, over the shared App client for installation work and `fetch` for the
 * check-runs API (which the shared port does not expose).
 *
 * App auth re-registers the App on every call: the shared service keeps its App
 * cache in memory and loses it on restart, so registration is the idempotent
 * first step, exactly as the legacy accounts controller does. A token
 * connection never registers anything — its PAT travels only in the
 * `Authorization` header, never in a URL.
 */
export class GitHubProviderClient {
    constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

    probe(
        connection: GitProviderConnectionSecrets
    ): Effect.Effect<GitProviderProbeResult, GitProviderApiError, GitHub> {
        return Effect.gen({ self: this }, function* () {
            return yield* this.accountLogin(connection).pipe(
                Effect.catch((error: GitProviderApiError) =>
                    Effect.succeed(failureToProbe(error))
                )
            )
        })
    }

    listRepositories(
        connection: GitProviderConnectionSecrets,
        page = 1
    ): Effect.Effect<
        { repositories: GitProviderRepository[]; truncated: boolean },
        GitProviderApiError,
        GitHub
    > {
        return Effect.gen({ self: this }, function* () {
            const base = connection.baseUrl || DEFAULT_BASE_URL
            if (connection.authKind === 'token') {
                const token = yield* this.requireToken(connection)
                const pageNumber = Math.max(1, page)
                const body = yield* Effect.tryPromise({
                    try: (signal) =>
                        gitProviderRequest({
                            signal,
                            fetchImpl: this.fetchImpl,
                            provider: PROVIDER,
                            url: `${base}/user/repos?per_page=${String(PAGE_SIZE)}&page=${String(pageNumber)}&sort=updated`,
                            headers: {
                                authorization: `Bearer ${token}`,
                                'x-github-api-version': '2022-11-28',
                            },
                        }),
                    catch: (cause) => portFailure(cause),
                })
                const items = Array.isArray(body) ? body : []
                const repositories = items
                    .map((item) => this.toRepository(item))
                    .filter(
                        (entry): entry is GitProviderRepository =>
                            entry !== null
                    )
                return {
                    repositories,
                    truncated: repositories.length >= PAGE_SIZE,
                }
            }
            const gitHub = yield* GitHub
            // An App is installed once PER ACCOUNT: a repository can live under
            // any of them, so list them all and de-duplicate by repository id.
            const installations = yield* gitHub
                .listInstallations(connection.id)
                .pipe(Effect.catch(() => Effect.succeed([])))
            const installationIds: readonly number[] =
                installations.length > 0
                    ? installations.map(
                          (entry: { readonly id: number }) => entry.id
                      )
                    : [yield* this.installationId(connection)]
            const seen = new Set<string>()
            const all: GitProviderRepository[] = []
            for (const installationId of installationIds) {
                const page = yield* gitHub
                    .listInstallationRepositories(connection.id, installationId)
                    .pipe(
                        Effect.mapError(portFailure),
                        Effect.catch(() => Effect.succeed([]))
                    )
                for (const item of page) {
                    const mapped = this.toRepository(item)
                    if (mapped === null || seen.has(mapped.id)) continue
                    seen.add(mapped.id)
                    all.push(mapped)
                }
            }
            const pageNumber = Math.max(1, page)
            const start = (pageNumber - 1) * PAGE_SIZE
            return {
                repositories: all.slice(start, start + PAGE_SIZE),
                truncated: all.length > start + PAGE_SIZE,
            }
        })
    }

    listBranches(
        connection: GitProviderConnectionSecrets,
        owner: string,
        repository: string
    ): Effect.Effect<GitProviderBranch[], GitProviderApiError, GitHub> {
        return Effect.gen({ self: this }, function* () {
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const token = yield* this.token(connection, owner)
            const repo = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`,
                        headers: this.authHeaders(token),
                    }),
                catch: (cause) => portFailure(cause),
            })
            const defaultBranch = stringField(
                asRecord(repo) ?? {},
                'default_branch'
            )
            const branches = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        url: `${base}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/branches?per_page=${String(PAGE_SIZE)}`,
                        headers: this.authHeaders(token),
                    }),
                catch: (cause) => portFailure(cause),
            })
            const items = Array.isArray(branches) ? branches : []
            return items.map((item) => {
                const record = asRecord(item) ?? {}
                const name = stringField(record, 'name') ?? ''
                const commit = asRecord(record.commit)
                return {
                    name,
                    commitSha: commit ? stringField(commit, 'sha') : null,
                    isDefault: defaultBranch !== null && name === defaultBranch,
                }
            })
        })
    }

    registerWebhook(
        connection: GitProviderConnectionSecrets,
        repositoryFullName: string,
        webhookUrl: string
    ): Effect.Effect<
        GitProviderWebhookRegistration,
        GitProviderApiError,
        GitHub
    > {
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
            const secret = connection.webhookSecret ?? ''
            const base = connection.baseUrl || DEFAULT_BASE_URL
            const token = yield* this.token(connection, parsed.owner)
            const body = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'POST',
                        url: `${base}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repository)}/hooks`,
                        headers: this.authHeaders(token),
                        body: {
                            name: 'web',
                            active: true,
                            events: ['pull_request', 'push'],
                            config: {
                                url: webhookUrl,
                                content_type: 'json',
                                secret,
                                insecure_ssl: '0',
                            },
                        },
                    }),
                catch: (cause) => portFailure(cause),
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
    ): Effect.Effect<void, GitProviderApiError, GitHub> {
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
            const token = yield* this.token(connection, parsed.owner)
            yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'DELETE',
                        url: `${base}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repository)}/hooks/${encodeURIComponent(webhookId)}`,
                        headers: this.authHeaders(token),
                    }),
                catch: (cause) => portFailure(cause),
            }).pipe(
                // The provider already forgot the hook: removal is idempotent.
                Effect.catchIf(
                    (error) =>
                        error instanceof ApiError && error.kind === 'not_found',
                    () => Effect.void
                )
            )
        })
    }

    /**
     * A GitHub App posts CHECK RUNS: the id it returns is what a later
     * delivery updates in place. A PAT cannot generally create check runs, so
     * a token connection falls back to COMMIT STATUSES, which are keyed by
     * context and replace their own state — the check id stays null.
     */
    postStatus(
        connection: GitProviderConnectionSecrets,
        input: GitProviderStatusInput
    ): Effect.Effect<GitProviderStatusResult, GitProviderApiError, GitHub> {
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
            const token = yield* this.token(connection, parsed.owner)
            const owner = encodeURIComponent(parsed.owner)
            const repository = encodeURIComponent(parsed.repository)
            if (connection.authKind !== 'app') {
                // Commit statuses: the same context replaces the displayed
                // state, so no id is carried and nothing is PATCHed.
                const state =
                    input.state === 'success'
                        ? 'success'
                        : input.state === 'failure'
                          ? 'failure'
                          : input.state === 'error'
                            ? 'error'
                            : 'pending'
                yield* Effect.tryPromise({
                    try: (signal) =>
                        gitProviderRequest({
                            signal,
                            fetchImpl: this.fetchImpl,
                            provider: PROVIDER,
                            method: 'POST',
                            url: `${base}/repos/${owner}/${repository}/statuses/${encodeURIComponent(input.commitSha)}`,
                            headers: this.authHeaders(token),
                            body: {
                                state,
                                context: input.context,
                                description: input.description.slice(0, 140),
                                ...(input.targetUrl === null
                                    ? {}
                                    : { target_url: input.targetUrl }),
                            },
                        }),
                    catch: (cause) => portFailure(cause),
                })
                return { externalId: null, providerSupportsUpdate: true }
            }
            const conclusion =
                input.state === 'success'
                    ? 'success'
                    : input.state === 'failure'
                      ? 'failure'
                      : input.state === 'error'
                        ? 'action_required'
                        : null
            const status =
                input.state === 'queued'
                    ? 'queued'
                    : input.state === 'in_progress'
                      ? 'in_progress'
                      : 'completed'
            if (input.externalCheckId !== undefined) {
                const updated = yield* Effect.tryPromise({
                    try: (signal) =>
                        gitProviderRequest({
                            signal,
                            fetchImpl: this.fetchImpl,
                            provider: PROVIDER,
                            method: 'PATCH',
                            url: `${base}/repos/${owner}/${repository}/check-runs/${encodeURIComponent(input.externalCheckId ?? '')}`,
                            headers: this.authHeaders(token),
                            body: {
                                status,
                                ...(conclusion === null ? {} : { conclusion }),
                                ...(input.targetUrl === null
                                    ? {}
                                    : { details_url: input.targetUrl }),
                            },
                        }),
                    catch: (cause) => portFailure(cause),
                })
                const record = asRecord(updated) ?? {}
                return {
                    externalId: idField(record, 'id') ?? input.externalCheckId,
                    providerSupportsUpdate: true,
                }
            }
            const created = yield* Effect.tryPromise({
                try: (signal) =>
                    gitProviderRequest({
                        signal,
                        fetchImpl: this.fetchImpl,
                        provider: PROVIDER,
                        method: 'POST',
                        url: `${base}/repos/${owner}/${repository}/check-runs`,
                        headers: this.authHeaders(token),
                        body: {
                            name: input.context,
                            head_sha: input.commitSha,
                            status,
                            ...(conclusion === null ? {} : { conclusion }),
                            ...(input.targetUrl === null
                                ? {}
                                : { details_url: input.targetUrl }),
                            output: {
                                title: input.description.slice(0, 255),
                                summary: input.description.slice(0, 65535),
                            },
                            external_id: input.context.slice(0, 255),
                        },
                    }),
                catch: (cause) => portFailure(cause),
            })
            const record = asRecord(created) ?? {}
            return {
                externalId: idField(record, 'id'),
                providerSupportsUpdate: true,
            }
        })
    }

    // ── private ────────────────────────────────────────────────────────────

    private authHeaders(token: string): Record<string, string> {
        return {
            authorization: `Bearer ${token}`,
            'x-github-api-version': '2022-11-28',
        }
    }

    private requireToken(
        connection: GitProviderConnectionSecrets
    ): Effect.Effect<string, GitProviderApiError> {
        const token = connection.accessToken
        if (token === null || token.length === 0) {
            return Effect.fail(
                new ApiError(
                    'unauthorized',
                    'the GitHub connection has no access token',
                    PROVIDER
                )
            )
        }
        return Effect.succeed(token)
    }

    /**
     * Register the App with the shared client, then resolve its installation.
     *
     * An App is installed once PER ACCOUNT (a personal account and every org),
     * each with its own id. When `owner` is known the installation whose
     * `accountLogin` matches it wins; otherwise the stored id is used, then
     * the first installation GitHub reports. A listing failure falls back to
     * the stored/first installation exactly as before.
     */
    private installationId(
        connection: GitProviderConnectionSecrets,
        owner?: string
    ): Effect.Effect<number, GitProviderApiError, GitHub> {
        return Effect.gen({ self: this }, function* () {
            const gitHub = yield* GitHub
            yield* gitHub
                .registerInstallation(connection.id, {
                    appId: connection.appId ?? '',
                    privateKey: connection.privateKey ?? '',
                    ...(connection.clientId === null
                        ? {}
                        : { clientId: connection.clientId }),
                    ...(connection.clientSecret === null
                        ? {}
                        : { clientSecret: connection.clientSecret }),
                    ...(connection.webhookSecret === null
                        ? {}
                        : { webhookSecret: connection.webhookSecret }),
                })
                .pipe(Effect.mapError(portFailure))
            const installations = yield* gitHub
                .listInstallations(connection.id)
                .pipe(Effect.catch(() => Effect.succeed([])))
            if (owner !== undefined && owner.length > 0) {
                const wanted = owner.trim().toLowerCase()
                const match = installations.find(
                    (entry) =>
                        entry.accountLogin.trim().toLowerCase() === wanted
                )
                if (match !== undefined) return match.id
            }
            const stored = Number(connection.installationId)
            if (Number.isFinite(stored) && stored > 0) return stored
            const first = installations[0]
            if (first === undefined) {
                return yield* Effect.fail(
                    new ApiError(
                        'not_found',
                        'the GitHub App is not installed on any account',
                        PROVIDER
                    )
                )
            }
            return first.id
        })
    }

    private token(
        connection: GitProviderConnectionSecrets,
        owner?: string
    ): Effect.Effect<string, GitProviderApiError, GitHub> {
        return Effect.gen({ self: this }, function* () {
            if (connection.authKind !== 'app') {
                return yield* this.requireToken(connection)
            }
            const gitHub = (yield* GitHub) as GitHubTokenPort
            const installationId = yield* this.installationId(connection, owner)
            return yield* gitHub
                .getInstallationAccessToken(connection.id, installationId)
                .pipe(Effect.mapError(portFailure))
        })
    }

    /** Probe body: the account login and the capabilities the credential proved. */
    private accountLogin(
        connection: GitProviderConnectionSecrets
    ): Effect.Effect<GitProviderProbeResult, GitProviderApiError, GitHub> {
        return Effect.gen({ self: this }, function* () {
            const base = connection.baseUrl || DEFAULT_BASE_URL
            if (connection.authKind === 'token') {
                const token = yield* this.requireToken(connection)
                const body = yield* Effect.tryPromise({
                    try: (signal) =>
                        gitProviderRequest({
                            signal,
                            fetchImpl: this.fetchImpl,
                            provider: PROVIDER,
                            url: `${base}/user`,
                            headers: this.authHeaders(token),
                        }),
                    catch: (cause) => portFailure(cause),
                })
                const login = stringField(asRecord(body) ?? {}, 'login')
                return {
                    status: 'connected' as const,
                    detail: null,
                    accountLogin: login,
                    capabilities: {
                        repositoryRead: true,
                        branchRead: true,
                        webhookRegistration: true,
                        statusWrite: true,
                        // The checks API needs an App installation token.
                        checkRuns: false,
                    },
                }
            }
            const installationId = yield* this.installationId(
                connection,
                connection.accountLogin ?? undefined
            )
            const gitHub = yield* GitHub
            const repositories = yield* gitHub
                .listInstallationRepositories(connection.id, installationId)
                .pipe(Effect.mapError(portFailure))
            const installations = yield* gitHub
                .listInstallations(connection.id)
                .pipe(
                    Effect.catch(() =>
                        Effect.succeed(
                            [] as { id: number; accountLogin: string }[]
                        )
                    )
                )
            const account =
                installations.find((entry) => entry.id === installationId) ??
                null
            return {
                status: 'connected' as const,
                detail:
                    repositories.length === 0
                        ? 'the installation can read no repositories yet'
                        : null,
                accountLogin: account?.accountLogin ?? null,
                capabilities: {
                    repositoryRead: true,
                    branchRead: true,
                    webhookRegistration: true,
                    statusWrite: true,
                    checkRuns: true,
                },
            }
        })
    }

    private toRepository(item: unknown): GitProviderRepository | null {
        const record = asRecord(item)
        if (record === null) return null
        const fullName =
            stringField(record, 'fullName') ?? stringField(record, 'full_name')
        if (fullName === null) return null
        const ownerRecord = asRecord(record.owner)
        const owner =
            (ownerRecord ? stringField(ownerRecord, 'login') : null) ??
            fullName.slice(0, Math.max(0, fullName.lastIndexOf('/')))
        const id = record.id
        return {
            id:
                typeof id === 'number' || typeof id === 'string'
                    ? String(id)
                    : fullName,
            owner,
            name: stringField(record, 'name') ?? repositoryNameOf(fullName),
            fullName,
            url:
                stringField(record, 'htmlUrl') ??
                stringField(record, 'html_url') ??
                `https://github.com/${fullName}`,
            private: booleanField(record, 'private'),
            defaultBranch:
                stringField(record, 'defaultBranch') ??
                stringField(record, 'default_branch') ??
                'main',
            description: stringField(record, 'description'),
            updatedAt:
                stringField(record, 'updatedAt') ??
                stringField(record, 'updated_at'),
        }
    }
}
