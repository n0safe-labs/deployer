/**
 * The git-provider seam: what a connection is, what a provider client answers,
 * and the one typed failure they share.
 *
 * Nothing in this file imports Effect's service layer; the clients and the
 * registry own that. The HTTP helper is a plain Promise so a client stays a
 * small adapter over `fetch` and a spec can hand it a fake.
 */

export type GitProviderName = 'github' | 'gitlab' | 'bitbucket' | 'gitea'

export type GitProviderConnectionAuthKind = 'app' | 'token' | 'app_password'

/** What a probe proved. `checkRuns` is true only where the provider has check runs. */
export type GitProviderCapabilities = {
    repositoryRead: boolean
    branchRead: boolean
    webhookRegistration: boolean
    statusWrite: boolean
    checkRuns: boolean
}

/**
 * A connection with its secrets UNSEALED, as only the store and the clients
 * see it. It never crosses the service's view mapper.
 */
export type GitProviderConnectionSecrets = {
    id: string
    name: string
    provider: string
    baseUrl: string
    authKind: string
    accountLogin: string | null
    username: string | null
    appId: string | null
    clientId: string | null
    installationId: string | null
    privateKey: string | null
    clientSecret: string | null
    accessToken: string | null
    webhookSecret: string | null
}

export type GitProviderRepository = {
    id: string
    owner: string
    name: string
    fullName: string
    url: string
    private: boolean
    defaultBranch: string
    description: string | null
    updatedAt: string | null
}

export type GitProviderBranch = {
    name: string
    commitSha: string | null
    isDefault: boolean
}

export type GitProviderProbeStatus = 'connected' | 'unauthorized' | 'error'

export type GitProviderProbeResult = {
    status: GitProviderProbeStatus
    detail: string | null
    accountLogin: string | null
    capabilities: GitProviderCapabilities
}

export type GitProviderWebhookRegistration = {
    registered: boolean
    webhookId: string | null
    url: string | null
    /** Why the provider refused, when it did. */
    reason: string | null
}

export type GitProviderStatusState =
    'queued' | 'in_progress' | 'success' | 'failure' | 'error'

export type GitProviderStatusInput = {
    /** `owner/repo`. */
    repositoryFullName: string
    commitSha: string
    state: GitProviderStatusState
    context: string
    description: string
    targetUrl: string | null
    /** The provider-side check id from a previous write, when the provider has one. */
    externalCheckId?: string | undefined
}

export type GitProviderStatusResult = {
    /** The provider-side id of the check that was created/updated, when it has one. */
    externalId: string | null
    /** True when a later write can update the same check instead of posting a new one. */
    providerSupportsUpdate: boolean
}

/** A connection candidate for webhook signature verification (secret unsealed). */
export type GitProviderWebhookCandidate = {
    id: string
    name: string
    provider: string
    baseUrl: string
    accountLogin: string | null
    webhookSecret: string | null
}

export type GitProviderApiErrorKind =
    'unauthorized' | 'not_found' | 'unsupported' | 'unavailable' | 'invalid'

/**
 * A typed provider failure. `status` is the provider's HTTP status when there
 * was one. The message never contains a credential: clients build it from the
 * method, the path and the status only.
 */
export class GitProviderApiError extends Error {
    constructor(
        readonly kind: GitProviderApiErrorKind,
        message: string,
        readonly provider: string,
        readonly status: number | null = null
    ) {
        super(message)
        this.name = 'GitProviderApiError'
    }
}

/** Ten seconds is a screen-blocking budget; a provider that needs more is unavailable. */
export const GIT_PROVIDER_TIMEOUT_MS = 10_000

/**
 * Narrow any thrown value onto the provider seam's typed error. A client's
 * `catch` uses this so an unexpected `TypeError` cannot escape as a defect.
 */
export function toGitProviderApiError(
    cause: unknown,
    provider: string
): GitProviderApiError {
    if (cause instanceof GitProviderApiError) return cause
    return new GitProviderApiError(
        'unavailable',
        cause instanceof Error ? cause.message : `${provider} did not answer`,
        provider,
        null
    )
}

export function joinProviderUrl(baseUrl: string, path: string): string {
    return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

/** `owner/repo` split with GitLab-style nested groups kept on the owner side. */
export function splitRepositoryFullName(fullName: string): {
    owner: string
    repository: string
} | null {
    const trimmed = fullName.trim()
    const slash = trimmed.lastIndexOf('/')
    if (slash <= 0 || slash === trimmed.length - 1) return null
    return {
        owner: trimmed.slice(0, slash),
        repository: trimmed.slice(slash + 1),
    }
}

/** `name` from `owner/name`, or the whole value when it has no slash. */
export function repositoryNameOf(fullName: string): string {
    return fullName.includes('/')
        ? fullName.slice(fullName.lastIndexOf('/') + 1)
        : fullName
}

export type GitProviderHttpRequest = {
    fetchImpl: typeof fetch
    provider: string
    url: string
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    headers?: Record<string, string>
    body?: unknown
    timeoutMs?: number
    /** The fiber's signal (C6): interruption aborts the request instead of outliving it. */
    signal?: AbortSignal
}

/** Path only: a query string may carry user input, and a token never belongs in either. */
function pathOf(url: string): string {
    try {
        return new URL(url).pathname
    } catch {
        return url
    }
}

function statusError(
    provider: string,
    url: string,
    method: string,
    status: number
): GitProviderApiError {
    const detail = `${provider} ${method} ${pathOf(url)} answered ${String(status)}`
    if (status === 401)
        return new GitProviderApiError('unauthorized', detail, provider, status)
    // 403 is a scope/permission refusal at every provider here (GitHub App
    // missing `checks:write`, GitLab token missing `api`, …): the credential
    // works, the capability does not.
    if (status === 403)
        return new GitProviderApiError('unsupported', detail, provider, status)
    if (status === 404)
        return new GitProviderApiError('not_found', detail, provider, status)
    if (status === 400 || status === 422)
        return new GitProviderApiError('invalid', detail, provider, status)
    return new GitProviderApiError('unavailable', detail, provider, status)
}

/**
 * One JSON request with a bounded timeout and a typed failure.
 *
 * `204`/empty bodies answer null. A provider that returns HTML (a proxy error
 * page) is `unavailable`, not a crash in the caller.
 */
export async function gitProviderRequest(
    request: GitProviderHttpRequest
): Promise<unknown> {
    const method = request.method ?? 'GET'
    const headers: Record<string, string> = {
        accept: 'application/json',
        ...(request.body === undefined
            ? {}
            : { 'content-type': 'application/json' }),
        ...request.headers,
    }
    let response: Response
    try {
        response = await request.fetchImpl(request.url, {
            method,
            headers,
            body:
                request.body === undefined
                    ? undefined
                    : JSON.stringify(request.body),
            signal:
                request.signal === undefined
                    ? AbortSignal.timeout(
                          request.timeoutMs ?? GIT_PROVIDER_TIMEOUT_MS
                      )
                    : AbortSignal.any([
                          request.signal,
                          AbortSignal.timeout(
                              request.timeoutMs ?? GIT_PROVIDER_TIMEOUT_MS
                          ),
                      ]),
        })
    } catch (cause) {
        throw new GitProviderApiError(
            'unavailable',
            `${request.provider} ${method} ${pathOf(request.url)} did not answer: ${
                cause instanceof Error ? cause.message : 'network error'
            }`,
            request.provider,
            null
        )
    }
    if (!response.ok) {
        throw statusError(
            request.provider,
            request.url,
            method,
            response.status
        )
    }
    if (response.status === 204) return null
    const text = await response.text()
    if (text.length === 0) return null
    try {
        return JSON.parse(text) as unknown
    } catch {
        throw new GitProviderApiError(
            'unavailable',
            `${request.provider} ${method} ${pathOf(request.url)} answered non-JSON`,
            request.provider,
            response.status
        )
    }
}

/** Narrows an unknown JSON body to a record without asserting a shape. */
export function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

export function stringField(
    value: Record<string, unknown>,
    key: string
): string | null {
    const field = value[key]
    return typeof field === 'string' && field.length > 0 ? field : null
}

export function booleanField(
    value: Record<string, unknown>,
    key: string
): boolean {
    return value[key] === true
}

/** A provider id that may arrive as a JSON number (GitHub) or a string. */
export function idField(
    value: Record<string, unknown>,
    key: string
): string | null {
    const field = value[key]
    if (typeof field === 'string' && field.length > 0) return field
    if (typeof field === 'number' && Number.isFinite(field)) {
        return String(field)
    }
    return null
}
