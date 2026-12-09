import {
    ConfigRepoInvalid,
    ConfigRepoUnavailable,
} from '../domain/config-repo.errors'

/** The git hosts the publish path can open a pull/merge request on. */
export type ConfigRepoProvider = 'github' | 'gitlab' | 'gitea' | 'bitbucket'

export type ParsedConfigRepoRemote = {
    readonly provider: ConfigRepoProvider
    /** Scheme + host of the provider web/API origin, without a trailing slash. */
    readonly origin: string
    /** The repository path with any `.git` suffix removed (`group/sub/repo`). */
    readonly path: string
    /** The first path segment (a GitLab nested group stays in `path`). */
    readonly owner: string
    readonly repo: string
}

export type ConfigRepoProviderCredentials = {
    readonly token: string
    /** Present when the remote URL embeds a username (Bitbucket Basic auth). */
    readonly username: string | null
}

export type ConfigRepoFetch = (
    input: string,
    init: {
        readonly method: string
        readonly headers: Record<string, string>
        readonly body: string
        readonly signal: AbortSignal
    }
) => Promise<Response>

export type CreateConfigRepoPullRequestInput = {
    readonly remoteUrl: string
    readonly head: string
    readonly base: string
    readonly title: string
    readonly body: string
    readonly credentials: ConfigRepoProviderCredentials
    /** Injectable for tests; defaults to the process `fetch`. */
    readonly fetchImpl?: ConfigRepoFetch
    readonly timeoutMs?: number
    /** The caller's fiber signal, combined with the request timeout. */
    readonly signal?: AbortSignal
}

export type CreatedConfigRepoPullRequest = {
    readonly url: string
    readonly number: number
}

/** The order the environment fallbacks are read in; the first non-empty wins. */
export const CONFIG_REPO_PROVIDER_TOKEN_ENV = [
    'CONFIG_REPO_PROVIDER_TOKEN',
    'GITHUB_TOKEN',
    'GITLAB_TOKEN',
    'GITEA_TOKEN',
    'BITBUCKET_TOKEN',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Parse `https://…`, `http://…` and the scp-like `git@host:owner/repo.git`
 * form into a provider and its repository coordinates. Returns null for a
 * remote that cannot be mapped onto the provider APIs, which keeps the caller
 * on the compare-URL degraded path.
 */
export function parseRemote(
    remoteUrl: string | null
): ParsedConfigRepoRemote | null {
    if (remoteUrl === null) return null
    const trimmed = remoteUrl.trim()
    if (trimmed === '') return null
    const scp = /^git@([^:]+):(.+)$/.exec(trimmed)
    const candidate =
        scp === null ? trimmed : `https://${scp[1] ?? ''}/${scp[2] ?? ''}`
    let url: URL
    try {
        url = new URL(candidate)
    } catch {
        return null
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null

    const repoPath = url.pathname
        .replace(/^\/+/, '')
        .replace(/\.git$/i, '')
        .replace(/\/+$/, '')
    const segments = repoPath.split('/').filter((segment) => segment !== '')
    if (segments.length < 2) return null
    const repo = segments[segments.length - 1]
    const owner = segments[0]
    if (repo === undefined || owner === undefined) return null

    const host = url.hostname.toLowerCase()
    const provider: ConfigRepoProvider =
        host === 'github.com'
            ? 'github'
            : host === 'bitbucket.org'
              ? 'bitbucket'
              : host.includes('gitlab')
                ? 'gitlab'
                : 'gitea'

    return {
        provider,
        origin: `${url.protocol}//${url.host}`,
        path: segments.join('/'),
        owner,
        repo,
    }
}

/**
 * Resolve the provider token the publish path may use.
 *
 * Credentials embedded in the remote URL win (the deployer already supports a
 * token-authenticated HTTPS remote), then the environment fallbacks in
 * `CONFIG_REPO_PROVIDER_TOKEN_ENV` order. An empty value is absent. The token
 * is never logged and never returned in an error message.
 */
export function providerTokenFor(
    remoteUrl: string | null,
    env: NodeJS.ProcessEnv = process.env
): ConfigRepoProviderCredentials | null {
    if (remoteUrl !== null) {
        const scp = /^git@([^:]+):(.+)$/.exec(remoteUrl.trim())
        const candidate =
            scp === null
                ? remoteUrl.trim()
                : `https://${scp[1] ?? ''}/${scp[2] ?? ''}`
        try {
            const url = new URL(candidate)
            const password = url.password
                ? decodeURIComponent(url.password)
                : ''
            if (password !== '') {
                const username = url.username
                    ? decodeURIComponent(url.username)
                    : ''
                return {
                    token: password,
                    username: username === '' ? null : username,
                }
            }
        } catch {
            // Not a URL: fall through to the environment tokens.
        }
    }
    for (const name of CONFIG_REPO_PROVIDER_TOKEN_ENV) {
        const value = env[name]
        if (typeof value === 'string' && value.trim() !== '') {
            return { token: value.trim(), username: null }
        }
    }
    return null
}

/** The PR title: the commit message's first line, capped at 200 characters. */
export function pullRequestTitle(message: string): string {
    const first = message.split(/\r?\n/, 1)[0]?.trim() ?? ''
    return (first === '' ? 'Update config' : first).slice(0, 200)
}

/** The PR body: provenance the reviewer can tie back to the publish preview. */
export function pullRequestBody(input: {
    readonly commit: string
    readonly fileCount: number
    readonly previewHash: string
}): string {
    return [
        `Commit: ${input.commit}`,
        `Files: ${String(input.fileCount)}`,
        `Preview: ${input.previewHash}`,
    ].join('\n')
}

function redact(message: string, token: string): string {
    if (token === '') return message
    return message.split(token).join('[redacted]')
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function providerMessage(text: string): string {
    const trimmed = text.trim()
    if (trimmed === '') return 'no response body'
    try {
        const payload: unknown = JSON.parse(trimmed)
        if (isRecord(payload)) {
            if (typeof payload.message === 'string') return payload.message
            if (typeof payload.error_description === 'string')
                return payload.error_description
            if (typeof payload.error === 'string') return payload.error
            if (
                isRecord(payload.error) &&
                typeof payload.error.message === 'string'
            )
                return payload.error.message
        }
    } catch {
        // A plain-text provider error is still useful; fall through.
    }
    return trimmed.slice(0, 500)
}

type PullRequestRequest = {
    readonly url: string
    readonly headers: Record<string, string>
    readonly body: Record<string, unknown>
}

function pullRequestRequest(
    remote: ParsedConfigRepoRemote,
    input: {
        readonly head: string
        readonly base: string
        readonly title: string
        readonly body: string
        readonly credentials: ConfigRepoProviderCredentials
    }
): PullRequestRequest {
    const { token, username } = input.credentials
    switch (remote.provider) {
        case 'github':
            return {
                url: `https://api.github.com/repos/${remote.owner}/${remote.repo}/pulls`,
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: 'application/vnd.github+json',
                    'X-GitHub-Api-Version': '2022-11-28',
                    'Content-Type': 'application/json',
                },
                body: {
                    title: input.title,
                    head: input.head,
                    base: input.base,
                    body: input.body,
                },
            }
        case 'gitlab':
            return {
                url: `${remote.origin}/api/v4/projects/${encodeURIComponent(remote.path)}/merge_requests`,
                headers: {
                    'PRIVATE-TOKEN': token,
                    'Content-Type': 'application/json',
                },
                body: {
                    source_branch: input.head,
                    target_branch: input.base,
                    title: input.title,
                    description: input.body,
                },
            }
        case 'gitea':
            return {
                url: `${remote.origin}/api/v1/repos/${remote.owner}/${remote.repo}/pulls`,
                headers: {
                    Authorization: `token ${token}`,
                    'Content-Type': 'application/json',
                },
                body: {
                    head: input.head,
                    base: input.base,
                    title: input.title,
                    body: input.body,
                },
            }
        case 'bitbucket':
            return {
                url: `https://api.bitbucket.org/2.0/repositories/${remote.owner}/${remote.repo}/pullrequests`,
                headers: {
                    Authorization:
                        username === null
                            ? `Bearer ${token}`
                            : `Basic ${btoa(`${username}:${token}`)}`,
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                },
                body: {
                    title: input.title,
                    source: { branch: { name: input.head } },
                    destination: { branch: { name: input.base } },
                    description: input.body,
                },
            }
    }
}

function createdPullRequest(
    provider: ConfigRepoProvider,
    payload: unknown
): CreatedConfigRepoPullRequest | null {
    if (!isRecord(payload)) return null
    if (provider === 'gitlab') {
        return typeof payload.web_url === 'string' &&
            typeof payload.iid === 'number'
            ? { url: payload.web_url, number: payload.iid }
            : null
    }
    if (provider === 'bitbucket') {
        const links = payload.links
        const html = isRecord(links) ? links.html : undefined
        return isRecord(html) &&
            typeof html.href === 'string' &&
            typeof payload.id === 'number'
            ? { url: html.href, number: payload.id }
            : null
    }
    return typeof payload.html_url === 'string' &&
        typeof payload.number === 'number'
        ? { url: payload.html_url, number: payload.number }
        : null
}

/**
 * Create a real pull/merge request through the provider's REST API.
 *
 * Throws a typed `ConfigRepoInvalid` (the provider refused the request) or
 * `ConfigRepoUnavailable` (network/timeout/5xx). The caller only takes this
 * path when a token exists; the no-token path stays the honest compare URL.
 * Every error message is redacted, so the token can never reach a log or a
 * client.
 */
export async function createConfigRepoPullRequest(
    input: CreateConfigRepoPullRequestInput
): Promise<CreatedConfigRepoPullRequest> {
    const remote = parseRemote(input.remoteUrl)
    if (remote === null) {
        throw new ConfigRepoInvalid({
            reason: 'The configured config-repository remote is not a supported provider (github, gitlab, gitea or bitbucket).',
        })
    }
    const request = pullRequestRequest(remote, input)
    const doFetch: ConfigRepoFetch =
        input.fetchImpl ??
        ((url, init) => fetch(url, init))
    const token = input.credentials.token

    let response: Response
    try {
        response = await doFetch(request.url, {
            method: 'POST',
            headers: request.headers,
            body: JSON.stringify(request.body),
            signal:
                input.signal === undefined
                    ? AbortSignal.timeout(input.timeoutMs ?? 15_000)
                    : AbortSignal.any([
                          input.signal,
                          AbortSignal.timeout(input.timeoutMs ?? 15_000),
                      ]),
        })
    } catch (error) {
        throw new ConfigRepoUnavailable({
            reason: `The ${remote.provider} API could not be reached: ${redact(errorMessage(error), token)}`,
        })
    }

    if (!response.ok) {
        const text = await response.text().catch(() => '')
        const message = redact(providerMessage(text), token)
        throw response.status >= 500
            ? new ConfigRepoUnavailable({
                  reason: `The ${remote.provider} API is unavailable (HTTP ${String(response.status)}): ${message}`,
              })
            : new ConfigRepoInvalid({
                  reason: `The ${remote.provider} API refused the pull request (HTTP ${String(response.status)}): ${message}`,
              })
    }

    const payload: unknown = await response.json().catch(() => null)
    const created = createdPullRequest(remote.provider, payload)
    if (created === null) {
        throw new ConfigRepoInvalid({
            reason: `The ${remote.provider} API returned a pull request without a web URL or number.`,
        })
    }
    return created
}
