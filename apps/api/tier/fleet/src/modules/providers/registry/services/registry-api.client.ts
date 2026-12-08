import { createHash } from 'node:crypto'

/**
 * FEAT-042 — the read-only Docker Registry HTTP API v2 client behind the console browser.
 *
 * The client speaks the registry protocol directly (never through the Docker engine), so a
 * browser request does not pull an image. It is deliberately independent of Effect and Nest:
 * the fleet service maps its typed failures to fleet errors and the BFF reshapes its answers.
 *
 * ── AUTH ─────────────────────────────────────────────────────────────────────
 * A stored credential is sent as `Basic` first. A `401` carrying a `Bearer` challenge is answered
 * by requesting a token from the challenge's realm (with the same Basic credential), and the one
 * token is reused for every later request in this client, keyed by scope. With no credential the
 * same flow runs without an `Authorization` header, which is how a public image is read.
 *
 * No password, token, or Authorization header is ever put in an error message, a result, or a
 * log call: this module has no logger at all.
 *
 * ── BOUNDS ──────────────────────────────────────────────────────────────────
 * Catalog pages are capped at 100 names; a local search scans at most 20 pages / 2,000 names
 * before returning `truncated: true` and a cursor. Tags are capped at 100 per page on the wire
 * and 50 by the contract. Nothing here enumerates a whole registry unbounded.
 */

const DEFAULT_TIMEOUT_MS = 10_000
const USER_AGENT = 'deployer-registry-browser/1.0'
const MAX_PAGE = 100
const MAX_CATALOG_SCAN = 2_000
const CATALOG_PAGE_SIZE = 100

/** Manifest media types a tag may resolve to; an index and a single image both answer. */
const MANIFEST_ACCEPT = [
    'application/vnd.oci.image.index.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.v2+json',
].join(', ')

const DIGEST_PATTERN = /^[a-z0-9]+:[0-9a-f]{32,}$/i

export type RegistryApiErrorKind =
    'unauthorized' | 'not_found' | 'invalid' | 'unavailable'

/** A typed registry failure. `status` is the registry's HTTP status when there was one. */
export class RegistryApiError extends Error {
    constructor(
        readonly kind: RegistryApiErrorKind,
        message: string,
        readonly status: number | null = null
    ) {
        super(message)
        this.name = 'RegistryApiError'
    }
}

export type RegistryCatalogPage =
    | {
          readonly supported: true
          readonly repositories: string[]
          /** The `last` cursor for the next page; null at the end. */
          readonly nextCursor: string | null
      }
    | {
          readonly supported: false
          /** What the registry answered; the screen shows this instead of an empty list. */
          readonly reason: string
      }

export type RegistryCatalogScan =
    | {
          readonly supported: true
          readonly repositories: string[]
          readonly nextCursor: string | null
          readonly scanned: number
          readonly truncated: boolean
      }
    | {
          readonly supported: false
          readonly reason: string
          readonly repositories: []
          readonly nextCursor: null
          readonly scanned: number
          readonly truncated: false
      }

export type RegistryTagPage = {
    /** Lexically ascending; this is the only order the API's `last` cursor is stable in. */
    readonly tags: string[]
    readonly nextCursor: string | null
}

export type RegistryManifestInfo = {
    readonly digest: string
    readonly mediaType: string | null
    readonly sizeBytes: number | null
    /** `Last-Modified` when the registry sends one; no portable tag timestamp exists. */
    readonly updatedAt: string | null
}

/** The outcome of a live `GET /v2/` with the stored credential. Never throws. */
export type RegistryProbeResult = {
    readonly reachable: boolean
    readonly status: number | null
    readonly detail: string | null
}

export type RegistryApiClientConfig = {
    /** The image host, normalized (`docker.io`, `ghcr.io`, `registry.example:5000`). */
    readonly host: string
    /** The stored credential. Null reads anonymously, for a public image. */
    readonly credential?: {
        readonly username: string
        readonly password: string
    } | null
    /** Test seam: `http://127.0.0.1:PORT`. Production leaves it undefined. */
    readonly baseUrl?: string
    readonly fetchImpl?: typeof fetch
    readonly timeoutMs?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function apiHost(host: string): string {
    return host === 'docker.io' ? 'registry-1.docker.io' : host
}

/**
 * The name the registry API expects. Docker Hub's official images live under `library/`; an
 * image pasted with its host is accepted by stripping the matching host prefix.
 */
export function registryRepositoryName(
    host: string,
    repository: string
): string {
    const normalized = host.trim().toLowerCase()
    let value = repository
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/\/+$/, '')
        .replace(/^\/+/, '')
    const hostPrefixes =
        normalized === 'docker.io'
            ? ['docker.io/', 'registry-1.docker.io/', 'index.docker.io/']
            : [`${normalized}/`]
    for (const prefix of hostPrefixes) {
        if (value.startsWith(prefix)) {
            value = value.slice(prefix.length)
            break
        }
    }
    if (value === '') {
        throw new RegistryApiError(
            'invalid',
            'Enter a repository name, like acme/api.'
        )
    }
    if (
        /\s/.test(value) ||
        /[A-Z]/.test(value) ||
        value.includes(':') ||
        value.includes('@')
    ) {
        throw new RegistryApiError(
            'invalid',
            'A repository name is lowercase and has no spaces, tag or digest. Enter the tag separately.'
        )
    }
    const segments = value.split('/')
    if (
        segments.some(
            (segment) => segment === '' || segment === '.' || segment === '..'
        )
    ) {
        throw new RegistryApiError(
            'invalid',
            'A repository name has no empty, "." or ".." segment.'
        )
    }
    if (normalized === 'docker.io' && !value.includes('/')) {
        value = `library/${value}`
    }
    return value
}

/** A manifest reference: a tag or a digest. */
function checkReference(reference: string): string {
    const value = reference.trim()
    if (value === '' || /\s/.test(value) || value.includes('/')) {
        throw new RegistryApiError(
            'invalid',
            'A tag or digest has no spaces or slashes.'
        )
    }
    return value
}

/** One `WWW-Authenticate` challenge: `Bearer realm="…",service="…"`. */
function parseChallenge(header: string | null): {
    scheme: string
    params: Record<string, string | undefined>
} | null {
    if (header === null) return null
    const [scheme = '', ...parts] = header.trim().split(/\s+/)
    if (scheme.length === 0) return null
    const params: Record<string, string | undefined> = {}
    for (const match of parts.join(' ').matchAll(/(\w+)="([^"]*)"/g)) {
        const [, key, value] = match
        if (key !== undefined && value !== undefined) params[key] = value
    }
    return { scheme: scheme.toLowerCase(), params }
}

function clampPage(value: number | undefined, fallback: number): number {
    if (value === undefined || !Number.isInteger(value)) return fallback
    return Math.min(MAX_PAGE, Math.max(1, value))
}

function asIsoTimestamp(value: string | null): string | null {
    if (value === null || value.trim() === '') return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function contentLength(value: string | null): number | null {
    if (value === null || !/^\d+$/.test(value)) return null
    const size = Number(value)
    return Number.isSafeInteger(size) ? size : null
}

function mediaTypeOf(value: string | null): string | null {
    if (value === null) return null
    const mediaType = value.split(';')[0]?.trim() ?? ''
    return mediaType === '' ? null : mediaType
}

function bodyMediaType(body: ArrayBuffer): string | null {
    try {
        const parsed: unknown = JSON.parse(Buffer.from(body).toString('utf8'))
        return isRecord(parsed) && typeof parsed.mediaType === 'string'
            ? parsed.mediaType
            : null
    } catch {
        return null
    }
}

/** The `last` value of the `rel="next"` Link header, when the registry sends one. */
function nextCursorFromLink(
    header: string | null,
    baseUrl: string
): string | null {
    if (header === null) return null
    for (const part of header.split(',')) {
        if (!/rel\s*=\s*"?next"?/i.test(part)) continue
        const target = /<([^>]+)>/.exec(part)?.[1]
        if (target === undefined) continue
        try {
            return new URL(target, baseUrl).searchParams.get('last')
        } catch {
            // A malformed Link is not a registry failure; fall back to the page length.
        }
    }
    return null
}

export class RegistryApiClient {
    private readonly host: string
    private readonly baseUrl: string
    private readonly basic: string | null
    private readonly fetchImpl: typeof fetch
    private readonly timeoutMs: number
    private readonly tokens = new Map<string, string>()

    constructor(config: RegistryApiClientConfig) {
        this.host = config.host.trim().toLowerCase()
        this.baseUrl = (
            config.baseUrl ?? `https://${apiHost(this.host)}`
        ).replace(/\/+$/, '')
        this.basic =
            config.credential !== undefined &&
            config.credential !== null &&
            config.credential.username !== ''
                ? `Basic ${Buffer.from(
                      `${config.credential.username}:${config.credential.password}`
                  ).toString('base64')}`
                : null
        this.fetchImpl = config.fetchImpl ?? globalThis.fetch
        this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    }

    /**
     * Proves the stored credential the way a pull does: `/v2/` answers `401` with a
     * Bearer challenge, the challenge's realm issues a token for those credentials,
     * and a second `/v2/` with that token answers `200`. A preemptive `Basic` header
     * alone cannot prove it — a token registry rejects that even when the credential
     * is right.
     *
     * The outcome is data, not an exception: an unreachable registry is something
     * the settings screen reports.
     */
    async probe(): Promise<RegistryProbeResult> {
        try {
            const { response } = await this.authorizedRequest('/v2/', {}, null)
            if (response.ok) {
                return {
                    reachable: true,
                    status: response.status,
                    detail: null,
                }
            }
            if (response.status === 401 || response.status === 403) {
                return {
                    reachable: false,
                    status: response.status,
                    detail: `registry rejected the credential (${String(response.status)})`,
                }
            }
            return {
                reachable: false,
                status: response.status,
                detail: `registry answered ${String(response.status)}`,
            }
        } catch (cause) {
            if (cause instanceof RegistryApiError) {
                if (cause.kind === 'unauthorized') {
                    return {
                        reachable: false,
                        status: cause.status ?? 401,
                        detail: 'registry rejected the credential (401)',
                    }
                }
                return {
                    reachable: false,
                    status: cause.status,
                    detail: cause.message,
                }
            }
            return {
                reachable: false,
                status: null,
                detail: cause instanceof Error ? cause.message : String(cause),
            }
        }
    }

    /** `GET /v2/_catalog`; `supported: false` is an answer, not an exception. */
    async listRepositories(
        input: {
            cursor?: string | undefined
            limit?: number | undefined
        } = {}
    ): Promise<RegistryCatalogPage> {
        const limit = clampPage(input.limit, 50)
        const params = new URLSearchParams({ n: String(limit) })
        if (input.cursor !== undefined && input.cursor !== '') {
            params.set('last', input.cursor)
        }
        const { response } = await this.authorizedRequest(
            `/v2/_catalog?${params.toString()}`,
            { headers: { accept: 'application/json' } },
            'registry:catalog:*'
        )

        if (
            response.status === 401 ||
            response.status === 403 ||
            response.status === 404
        ) {
            // A Basic-only registry answers 401 both for "bad password" and "no catalog". Prove
            // the credential against /v2/ before blaming it; a Bearer token already proved it.
            if (response.status === 401 && this.basic !== null) {
                const probe = await this.authorizedRequest('/v2/', {}, null)
                if (probe.response.status === 401) {
                    throw new RegistryApiError(
                        'unauthorized',
                        `The registry at '${this.host}' refused the stored credential (401).`,
                        401
                    )
                }
            }
            return {
                supported: false,
                reason: catalogReason(response.status, this.host),
            }
        }
        if (!response.ok) throw this.failure(response, 'the registry catalog')

        const body = await this.json(response, 'the registry catalog')
        // Defensive: a registry that ignores `last` would otherwise repeat a page forever.
        const repositories = this.repositoryNames(body).filter(
            (repository) =>
                input.cursor === undefined ||
                input.cursor === '' ||
                repository > input.cursor
        )
        const linkCursor = nextCursorFromLink(
            response.headers.get('link'),
            this.baseUrl
        )
        return {
            supported: true,
            repositories,
            nextCursor:
                linkCursor ??
                (repositories.length >= limit
                    ? (repositories.at(-1) ?? null)
                    : null),
        }
    }

    /**
     * A bounded local search. The registry has no portable repository-search endpoint, so the
     * client pages through the catalog and matches names itself. It stops after the requested
     * number of matches, at 2,000 scanned names, or at the end, and reports which happened.
     */
    async searchRepositories(
        input: {
            q?: string | undefined
            cursor?: string | undefined
            limit?: number | undefined
        } = {}
    ): Promise<RegistryCatalogScan> {
        const limit = clampPage(input.limit, 50)
        const needle = (input.q ?? '').trim().toLowerCase()
        if (needle === '') {
            const page = await this.listRepositories({
                cursor: input.cursor,
                limit,
            })
            if (!page.supported) {
                return {
                    supported: false,
                    reason: page.reason,
                    repositories: [],
                    nextCursor: null,
                    scanned: 0,
                    truncated: false,
                }
            }
            return {
                supported: true,
                repositories: page.repositories,
                nextCursor: page.nextCursor,
                scanned: page.repositories.length,
                truncated: false,
            }
        }

        const matches: string[] = []
        let cursor = input.cursor
        let scanned = 0
        for (;;) {
            const page = await this.listRepositories({
                cursor,
                limit: CATALOG_PAGE_SIZE,
            })
            if (!page.supported) {
                return {
                    supported: false,
                    reason: page.reason,
                    repositories: [],
                    nextCursor: null,
                    scanned,
                    truncated: false,
                }
            }
            const names = page.repositories
            scanned += names.length
            for (const repository of names) {
                if (repository.toLowerCase().includes(needle)) {
                    matches.push(repository)
                }
            }
            const after = names.at(-1) ?? cursor
            if (matches.length >= limit) {
                const pageMatches = matches.slice(0, limit)
                return {
                    supported: true,
                    repositories: pageMatches,
                    nextCursor: pageMatches.at(-1) ?? after ?? null,
                    scanned,
                    truncated: true,
                }
            }
            if (page.nextCursor === null) {
                return {
                    supported: true,
                    repositories: matches,
                    nextCursor: null,
                    scanned,
                    truncated: false,
                }
            }
            if (scanned >= MAX_CATALOG_SCAN || names.length === 0) {
                return {
                    supported: true,
                    repositories: matches,
                    nextCursor: page.nextCursor,
                    scanned,
                    truncated: true,
                }
            }
            cursor = page.nextCursor
        }
    }

    /** `GET /v2/<repository>/tags/list`, sorted lexically ascending and bounded. */
    async listTags(input: {
        repository: string
        cursor?: string | undefined
        limit?: number | undefined
    }): Promise<RegistryTagPage> {
        const repository = registryRepositoryName(this.host, input.repository)
        const limit = clampPage(input.limit, 50)
        const params = new URLSearchParams({ n: String(limit) })
        if (input.cursor !== undefined && input.cursor !== '') {
            params.set('last', input.cursor)
        }
        const { response } = await this.authorizedRequest(
            `/v2/${repository}/tags/list?${params.toString()}`,
            { headers: { accept: 'application/json' } },
            `repository:${repository}:pull`
        )
        if (response.status === 401 || response.status === 403) {
            throw new RegistryApiError(
                'unauthorized',
                `The registry at '${this.host}' refused to list tags for '${repository}' (${String(response.status)}).`,
                response.status
            )
        }
        if (response.status === 404) {
            throw new RegistryApiError(
                'not_found',
                `The registry does not know the repository '${repository}' (404).`,
                404
            )
        }
        if (!response.ok) throw this.failure(response, 'the tag list')

        const body = await this.json(response, 'the tag list')
        const tags = Array.isArray(body.tags)
            ? body.tags.filter((tag): tag is string => typeof tag === 'string')
            : []
        const ordered = [...new Set(tags)]
            .filter((tag) => input.cursor === undefined || tag > input.cursor)
            .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        const page = ordered.slice(0, limit)
        const hasMore =
            ordered.length > limit || (tags.length >= limit && page.length > 0)
        return {
            tags: page,
            nextCursor: hasMore ? (page.at(-1) ?? null) : null,
        }
    }

    /**
     * `HEAD /v2/<repository>/manifests/<reference>` (falling back to GET when HEAD is not
     * answered or the headers are incomplete). Nothing is pulled.
     */
    async resolveManifest(
        repositoryInput: string,
        referenceInput: string
    ): Promise<RegistryManifestInfo> {
        const repository = registryRepositoryName(this.host, repositoryInput)
        const reference = checkReference(referenceInput)
        const path = `/v2/${repository}/manifests/${encodeURIComponent(reference)}`
        const headers = { accept: MANIFEST_ACCEPT }
        const scope = `repository:${repository}:pull`

        let { response } = await this.authorizedRequest(
            path,
            { method: 'HEAD', headers },
            scope
        )
        if (response.status === 401 || response.status === 403) {
            throw new RegistryApiError(
                'unauthorized',
                `The registry at '${this.host}' refused the manifest for '${repository}:${reference}' (${String(response.status)}).`,
                response.status
            )
        }
        if (response.status === 404) {
            throw new RegistryApiError(
                'not_found',
                `The registry does not know '${repository}:${reference}' (404).`,
                404
            )
        }
        if (response.ok && this.completeManifestHeaders(response)) {
            return this.manifestFromResponse(response)
        }

        // HEAD 405, a registry that ignores HEAD, or a HEAD without a digest/size: read the body
        // once and hash exactly what the registry returned.
        ;({ response } = await this.authorizedRequest(
            path,
            { method: 'GET', headers },
            scope
        ))
        if (response.status === 401 || response.status === 403) {
            throw new RegistryApiError(
                'unauthorized',
                `The registry at '${this.host}' refused the manifest for '${repository}:${reference}' (${String(response.status)}).`,
                response.status
            )
        }
        if (response.status === 404) {
            throw new RegistryApiError(
                'not_found',
                `The registry does not know '${repository}:${reference}' (404).`,
                404
            )
        }
        if (!response.ok) throw this.failure(response, 'the manifest')
        const body = await response.arrayBuffer()
        const header = response.headers.get('docker-content-digest')?.trim()
        return {
            digest:
                header !== undefined && DIGEST_PATTERN.test(header)
                    ? header.toLowerCase()
                    : `sha256:${createHash('sha256')
                          .update(Buffer.from(body))
                          .digest('hex')}`,
            mediaType:
                mediaTypeOf(response.headers.get('content-type')) ??
                bodyMediaType(body),
            sizeBytes:
                contentLength(response.headers.get('content-length')) ??
                body.byteLength,
            updatedAt: asIsoTimestamp(response.headers.get('last-modified')),
        }
    }

    private repositoryNames(body: Record<string, unknown>): string[] {
        if (!Array.isArray(body.repositories)) {
            throw new RegistryApiError(
                'unavailable',
                `The registry at '${this.host}' answered without a repository list.`
            )
        }
        return body.repositories.filter(
            (entry): entry is string => typeof entry === 'string'
        )
    }

    private completeManifestHeaders(response: Response): boolean {
        const digest = response.headers.get('docker-content-digest')?.trim()
        return (
            digest !== undefined &&
            DIGEST_PATTERN.test(digest) &&
            contentLength(response.headers.get('content-length')) !== null
        )
    }

    private manifestFromResponse(response: Response): RegistryManifestInfo {
        return {
            digest: (response.headers.get('docker-content-digest') ?? '')
                .trim()
                .toLowerCase(),
            mediaType: mediaTypeOf(response.headers.get('content-type')),
            sizeBytes: contentLength(response.headers.get('content-length')),
            updatedAt: asIsoTimestamp(response.headers.get('last-modified')),
        }
    }

    private async authorizedRequest(
        path: string,
        init: RequestInit,
        scope: string | null
    ): Promise<{ response: Response; bearer: boolean }> {
        const url = `${this.baseUrl}${path}`
        let response = await this.send(url, init, this.basic)
        let bearer = false
        if (response.status === 401) {
            const challenge = parseChallenge(
                response.headers.get('www-authenticate')
            )
            if (challenge?.scheme === 'bearer') {
                bearer = true
                const token = await this.token(challenge, scope)
                response = await this.send(url, init, `Bearer ${token}`)
            }
        }
        return { response, bearer }
    }

    private async token(
        challenge: { params: Record<string, string | undefined> },
        scope: string | null
    ): Promise<string> {
        const realm = challenge.params.realm
        if (realm === undefined) {
            throw new RegistryApiError(
                'unauthorized',
                `The registry at '${this.host}' requires a bearer token but named no realm.`
            )
        }
        const requestedScope = challenge.params.scope ?? scope
        const cacheKey = `${realm}|${challenge.params.service ?? ''}|${requestedScope ?? ''}`
        const cached = this.tokens.get(cacheKey)
        if (cached !== undefined) return cached

        let url: URL
        try {
            url = new URL(realm, this.baseUrl)
        } catch {
            throw new RegistryApiError(
                'unavailable',
                `The registry at '${this.host}' named an unreadable token realm.`
            )
        }
        if (challenge.params.service !== undefined) {
            url.searchParams.set('service', challenge.params.service)
        }
        if (requestedScope !== null) {
            url.searchParams.set('scope', requestedScope)
        }
        let response: Response
        try {
            response = await this.fetchImpl(url, {
                headers: {
                    ...(this.basic === null
                        ? {}
                        : { authorization: this.basic }),
                    'user-agent': USER_AGENT,
                },
                signal: AbortSignal.timeout(this.timeoutMs),
            })
        } catch (cause) {
            throw new RegistryApiError(
                'unavailable',
                `Could not reach the token endpoint of '${this.host}': ${
                    cause instanceof Error ? cause.message : String(cause)
                }`
            )
        }
        if (response.status === 401 || response.status === 403) {
            throw new RegistryApiError(
                'unauthorized',
                `The token endpoint for '${this.host}' refused the stored credential (${String(response.status)}).`,
                response.status
            )
        }
        if (!response.ok) {
            throw new RegistryApiError(
                'unavailable',
                `The token endpoint for '${this.host}' answered ${String(response.status)}.`,
                response.status
            )
        }
        const body = await this.json(response, 'the registry token endpoint')
        const token = body.token ?? body.access_token
        if (typeof token !== 'string' || token.length === 0) {
            throw new RegistryApiError(
                'unavailable',
                `The token endpoint for '${this.host}' returned no token.`
            )
        }
        this.tokens.set(cacheKey, token)
        return token
    }

    private async send(
        url: string,
        init: RequestInit,
        authorization: string | null
    ): Promise<Response> {
        const headers = new Headers(init.headers)
        headers.set('user-agent', USER_AGENT)
        if (authorization !== null) {
            headers.set('authorization', authorization)
        }
        try {
            return await this.fetchImpl(url, {
                ...init,
                headers,
                signal: AbortSignal.timeout(this.timeoutMs),
            })
        } catch (cause) {
            throw new RegistryApiError(
                'unavailable',
                `Could not reach the registry at '${this.host}': ${
                    cause instanceof Error ? cause.message : String(cause)
                }`
            )
        }
    }

    private async json(
        response: Response,
        what: string
    ): Promise<Record<string, unknown>> {
        let body: unknown
        try {
            body = await response.json()
        } catch {
            throw new RegistryApiError(
                'unavailable',
                `The registry at '${this.host}' answered ${what} with unreadable JSON.`
            )
        }
        if (!isRecord(body)) {
            throw new RegistryApiError(
                'unavailable',
                `The registry at '${this.host}' answered ${what} with an unexpected body.`
            )
        }
        return body
    }

    private failure(response: Response, what: string): RegistryApiError {
        if (response.status === 401 || response.status === 403) {
            return new RegistryApiError(
                'unauthorized',
                `The registry at '${this.host}' refused ${what} (${String(response.status)}).`,
                response.status
            )
        }
        if (response.status === 404) {
            return new RegistryApiError(
                'not_found',
                `The registry at '${this.host}' does not know ${what} (404).`,
                404
            )
        }
        if (response.status >= 400 && response.status < 500) {
            return new RegistryApiError(
                'invalid',
                `The registry at '${this.host}' refused ${what} (${String(response.status)}).`,
                response.status
            )
        }
        return new RegistryApiError(
            'unavailable',
            `The registry at '${this.host}' answered ${what} with ${String(response.status)}.`,
            response.status
        )
    }
}

function catalogReason(status: number, host: string): string {
    if (status === 404) {
        return `The registry at '${host}' does not expose the Docker registry catalog ('/v2/_catalog' answered 404). Type a repository name below to list its tags.`
    }
    if (status === 403) {
        return `The registry at '${host}' does not allow this credential to list its catalog (403). Type a repository name below to list its tags.`
    }
    return `The registry at '${host}' does not expose its catalog to this credential (401). Type a repository name below to list its tags.`
}
