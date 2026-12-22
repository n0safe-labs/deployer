import { createHash } from 'node:crypto'

import {
    MANIFEST_ACCEPT,
    MAX_MANIFEST_BYTES,
    MAX_TAGS_PER_PAGE,
    MAX_TAG_SCAN,
    extractManifestReferences,
    redactRegistrySecrets,
    validateDigest,
    validateReference,
    validateRepository,
    validateTag,
} from './registry-mutations.rules'

/**
 * Dedicated OCI Distribution v2 client for external registry tag/manifest mutations.
 *
 * Independent of Effect and Nest: fetch is injectable (no real network in tests),
 * credentials/tokens never appear in errors/results, and every request carries an
 * AbortSignal timeout. Auth starts with Basic and answers a 401 `Bearer` challenge
 * by fetching/caching a token keyed by realm+service+scope (refreshing once when a
 * cached/initial bearer token is rejected). Docker Hub's real registry-1.docker.io
 * flow works unchanged.
 *
 * Digest semantics: manifest GETs hash the exact raw bytes and refuse a mismatch
 * against `Docker-Content-Digest` or a digest reference; PUTs re-resolve the pushed
 * tag and verify the digest. Deletes use the digest path and are never faked: 401/
 * 403/405/429/timeout are typed failures.
 */

const DEFAULT_TIMEOUT_MS = 15_000
const USER_AGENT = 'deployer-registry-mutations/1.0'
const DIGEST = /^[a-z0-9]+:[0-9a-f]{32,200}$/
const MAX_REFERRERS = 200

export type RegistryOciErrorKind =
    | 'unauthorized'
    | 'forbidden'
    | 'not_found'
    | 'method_not_allowed'
    | 'invalid'
    | 'unavailable'
    | 'timeout'
    | 'rate_limited'
    | 'digest_mismatch'
    | 'too_large'

export type RegistryOciErrorOptions = {
    readonly code?: string
    readonly retryAfterSeconds?: number | null
    readonly stage?: 'manifest' | 'after_put' | null
}

export class RegistryOciClientError extends Error {
    readonly code: string
    readonly dependency: string
    readonly retryAfterSeconds: number | null
    readonly stage: 'manifest' | 'after_put' | null

    constructor(
        readonly kind: RegistryOciErrorKind,
        message: string,
        readonly status: number | null = null,
        options: RegistryOciErrorOptions = {}
    ) {
        super(message)
        this.name = 'RegistryOciClientError'
        this.code = options.code ?? kind
        this.retryAfterSeconds = options.retryAfterSeconds ?? null
        this.stage = options.stage ?? null
        this.dependency = dependencyFor(kind)
    }
}

export function dependencyFor(kind: RegistryOciErrorKind): string {
    switch (kind) {
        case 'unauthorized':
        case 'forbidden':
            return 'registry-auth'
        case 'timeout':
        case 'unavailable':
            return 'registry-network'
        case 'rate_limited':
            return 'registry-rate-limit'
        case 'digest_mismatch':
            return 'registry-digest'
        case 'method_not_allowed':
            return 'registry-immutability'
        case 'too_large':
            return 'registry-manifest-limit'
        case 'not_found':
        case 'invalid':
            return 'registry-upstream'
    }
}

export type RegistryOciCredential = {
    readonly username: string
    readonly password: string
}

export type RegistryOciClientConfig = {
    readonly host: string
    readonly credential?: RegistryOciCredential | null
    /** Test seam: `http://127.0.0.1:PORT`; production leaves undefined. */
    readonly baseUrl?: string
    readonly fetchImpl?: typeof fetch
    readonly timeoutMs?: number
}

export type RegistryOciManifestSummary = {
    readonly digest: string
    readonly mediaType: string | null
    readonly schemaMediaType: string | null
    readonly sizeBytes: number
    readonly updatedAt: string | null
}

export type RegistryOciManifestDocument = RegistryOciManifestSummary & {
    readonly contentType: string
    readonly bytes: Uint8Array
    readonly document: Record<string, unknown>
}

export type RegistryOciReferrer = {
    readonly digest: string
    readonly mediaType: string | null
    readonly artifactType: string | null
}

export type RegistryOciReferrers = {
    readonly supported: boolean
    readonly referrers: RegistryOciReferrer[]
}

export type RegistryOciTagPage = {
    readonly tags: string[]
    readonly nextCursor: string | null
}

export type RegistryOciManifestListPage = {
    readonly manifests: {
        readonly digest: string
        readonly mediaType: string | null
        readonly schemaMediaType: string | null
        readonly sizeBytes: number | null
        readonly updatedAt: string | null
        readonly tags: string[]
    }[]
    readonly nextCursor: string | null
}

function apiHost(host: string): string {
    return host === 'docker.io' ? 'registry-1.docker.io' : host
}

function originOf(host: string): string {
    const local =
        host === 'localhost' ||
        host.startsWith('127.') ||
        host.startsWith('[::1]') ||
        host === '::1'
    return `${local ? 'http' : 'https'}://${apiHost(host)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function parseChallenge(header: string | null): {
    scheme: string
    params: Record<string, string | undefined>
} | null {
    if (header === null) return null
    const match = /^([A-Za-z]+)\s+(.+)$/s.exec(header.trim())
    if (match === null) return null
    const scheme = (match[1] ?? '').toLowerCase()
    const rest = match[2] ?? ''
    const params: Record<string, string | undefined> = {}
    for (const part of rest.split(',')) {
        const separator = part.indexOf('=')
        if (separator === -1) continue
        const key = part.slice(0, separator).trim().toLowerCase()
        const value = part
            .slice(separator + 1)
            .trim()
            .replace(/^"(.*)"$/s, '$1')
        if (key.length > 0) params[key] = value
    }
    return { scheme, params }
}

function mediaTypeOf(contentType: string | null): string | null {
    if (contentType === null) return null
    const value = contentType.split(';')[0]?.trim() ?? ''
    return value === '' ? null : value
}

function contentLength(value: string | null): number | null {
    if (value === null || !/^\d+$/.test(value.trim())) return null
    const parsed = Number(value.trim())
    return Number.isSafeInteger(parsed) ? parsed : null
}

function asIsoTimestamp(value: string | null): string | null {
    if (value === null || value.trim() === '') return null
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function digestOfBytes(
    bytes: Uint8Array,
    algorithm: 'sha256' | 'sha512' = 'sha256'
): string {
    const hash = createHash(algorithm).update(bytes).digest('hex')
    return `${algorithm}:${hash}`
}

function digestAlgorithm(digest: string): 'sha256' | 'sha512' | null {
    const prefix = digest.split(':')[0]
    return prefix === 'sha256' || prefix === 'sha512' ? prefix : null
}

function parseRetryAfter(value: string | null): number | null {
    if (value === null || value.trim() === '') return null
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
        const seconds = Number(trimmed)
        return Number.isSafeInteger(seconds)
            ? Math.min(86_400, Math.max(0, seconds))
            : null
    }
    const date = Date.parse(trimmed)
    if (Number.isNaN(date)) return null
    const seconds = Math.ceil((date - Date.now()) / 1000)
    return Math.min(86_400, Math.max(0, seconds))
}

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
            // Malformed Link falls back to page length.
        }
    }
    return null
}

function validateContentType(input: string): string | null {
    const value = input.trim()
    if (
        value.length === 0 ||
        value.length > 255 ||
        /[\r\n]/.test(value) ||
        !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*(\s*;.*)?$/i.test(
            value
        )
    ) {
        return null
    }
    return value
}

export class RegistryMutationOciClient {
    private readonly host: string
    private readonly baseUrl: string
    private readonly basic: string | null
    private readonly fetchImpl: typeof fetch
    private readonly timeoutMs: number
    private readonly secrets: string[]
    private readonly tokens = new Map<
        string,
        { token: string; expiresAt: number | null }
    >()

    constructor(config: RegistryOciClientConfig) {
        this.host = config.host.trim().toLowerCase()
        this.baseUrl = (config.baseUrl ?? originOf(this.host)).replace(
            /\/+$/,
            ''
        )
        const credential = config.credential ?? null
        this.basic =
            credential !== null && credential.username !== ''
                ? `Basic ${Buffer.from(
                      `${credential.username}:${credential.password}`
                  ).toString('base64')}`
                : null
        this.secrets =
            credential === null
                ? []
                : [credential.password, credential.username].filter(
                      (value) => value.length >= 3
                  )
        this.fetchImpl = config.fetchImpl ?? globalThis.fetch
        this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    }

    private safeMessage(message: string): string {
        return redactRegistrySecrets(message, this.secrets, 1024)
    }

    private error(
        kind: RegistryOciErrorKind,
        message: string,
        status: number | null = null,
        options: RegistryOciErrorOptions = {}
    ): RegistryOciClientError {
        return new RegistryOciClientError(
            kind,
            this.safeMessage(message),
            status,
            options
        )
    }

    private repository(input: string): string {
        const validated = validateRepository(this.host, input)
        if (!validated.ok) {
            throw this.error('invalid', validated.reason)
        }
        return validated.value
    }

    private reference(input: string): string {
        const validated = validateReference(input)
        if (!validated.ok) {
            throw this.error('invalid', validated.reason)
        }
        return validated.value
    }

    private digest(input: string): string {
        const validated = validateDigest(input)
        if (!validated.ok) {
            throw this.error('invalid', validated.reason)
        }
        return validated.value
    }

    /** `GET /v2/<repo>/tags/list`, bounded and ordered by cursor. */
    async listTags(input: {
        readonly repository: string
        readonly cursor?: string | undefined
        readonly limit?: number | undefined
    }): Promise<RegistryOciTagPage> {
        const repository = this.repository(input.repository)
        const limit = Math.min(
            MAX_TAGS_PER_PAGE,
            Math.max(1, Math.floor(input.limit ?? 50))
        )
        const params = new URLSearchParams({ n: String(limit) })
        if (input.cursor !== undefined && input.cursor !== '') {
            params.set('last', input.cursor)
        }
        const response = await this.authorizedRequest(
            `/v2/${repository}/tags/list?${params.toString()}`,
            { headers: { accept: 'application/json' } },
            `repository:${repository}:pull`
        )
        if (response.status === 401 || response.status === 403) {
            throw this.error(
                response.status === 401 ? 'unauthorized' : 'forbidden',
                `The registry at '${this.host}' refused to list tags for '${repository}' (${String(response.status)}).`,
                response.status
            )
        }
        if (response.status === 404) {
            throw this.error(
                'not_found',
                `The registry does not know the repository '${repository}' (404).`,
                404
            )
        }
        if (!response.ok) {
            throw this.failure(response, 'the tag list')
        }
        const body = await this.readJson(response, 'the tag list')
        const rawTags = Array.isArray(body.tags)
            ? body.tags.filter(
                  (tag): tag is string =>
                      typeof tag === 'string' && tag.length > 0
              )
            : []
        const ordered = [...new Set(rawTags)]
            .filter(
                (tag) =>
                    input.cursor === undefined ||
                    input.cursor === '' ||
                    tag > input.cursor
            )
            .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
        const page = ordered.slice(0, limit)
        const linkCursor = nextCursorFromLink(
            response.headers.get('link'),
            this.baseUrl
        )
        const hasMore =
            ordered.length > limit ||
            (rawTags.length >= limit && page.length > 0)
        return {
            tags: page,
            nextCursor: linkCursor ?? (hasMore ? (page.at(-1) ?? null) : null),
        }
    }

    /**
     * `HEAD /v2/<repo>/manifests/<reference>` with GET fallback when HEAD is not
     * answered or lacks digest/content-length. A digest reference is verified
     * against the raw bytes on GET.
     */
    async resolveManifest(
        repositoryInput: string,
        referenceInput: string
    ): Promise<RegistryOciManifestSummary> {
        const repository = this.repository(repositoryInput)
        const reference = this.reference(referenceInput)
        const path = `/v2/${repository}/manifests/${encodeURIComponent(reference)}`
        const headers = { accept: MANIFEST_ACCEPT }
        const scope = `repository:${repository}:pull`
        const response = await this.authorizedRequest(
            path,
            { method: 'HEAD', headers },
            scope
        )
        this.throwIfManifestStatus(response, repository, reference)
        if (response.ok && this.completeManifestHeaders(response)) {
            const digest = (response.headers.get('docker-content-digest') ?? '')
                .trim()
                .toLowerCase()
            if (DIGEST.test(digest)) {
                const contentType = response.headers.get('content-type')
                return {
                    digest,
                    mediaType: mediaTypeOf(contentType),
                    schemaMediaType: null,
                    sizeBytes:
                        contentLength(response.headers.get('content-length')) ??
                        0,
                    updatedAt: asIsoTimestamp(
                        response.headers.get('last-modified')
                    ),
                }
            }
        }
        const manifest = await this.getManifest(repository, reference)
        return {
            digest: manifest.digest,
            mediaType: manifest.mediaType,
            schemaMediaType: manifest.schemaMediaType,
            sizeBytes: manifest.sizeBytes,
            updatedAt: manifest.updatedAt,
        }
    }

    /** `GET` the manifest preserving raw bytes, contentType and schema media type. */
    async getManifest(
        repositoryInput: string,
        referenceInput: string
    ): Promise<RegistryOciManifestDocument> {
        const repository = this.repository(repositoryInput)
        const reference = this.reference(referenceInput)
        const response = await this.authorizedRequest(
            `/v2/${repository}/manifests/${encodeURIComponent(reference)}`,
            {
                method: 'GET',
                headers: { accept: MANIFEST_ACCEPT },
            },
            `repository:${repository}:pull`
        )
        this.throwIfManifestStatus(response, repository, reference)
        if (!response.ok) {
            throw this.failure(response, 'the manifest')
        }
        const declaredLength = contentLength(
            response.headers.get('content-length')
        )
        if (declaredLength !== null && declaredLength > MAX_MANIFEST_BYTES) {
            throw this.error(
                'too_large',
                `The manifest for '${repository}:${reference}' exceeds ${String(MAX_MANIFEST_BYTES)} bytes. Use the registry console to inspect it.`,
                null,
                { code: 'manifest_too_large' }
            )
        }
        let bytes: Uint8Array
        try {
            bytes = new Uint8Array(await response.arrayBuffer())
        } catch {
            throw this.error(
                'unavailable',
                `The registry at '${this.host}' returned an unreadable manifest body for '${repository}:${reference}'.`
            )
        }
        if (bytes.byteLength > MAX_MANIFEST_BYTES) {
            throw this.error(
                'too_large',
                `The manifest for '${repository}:${reference}' exceeds ${String(MAX_MANIFEST_BYTES)} bytes. Use the registry console to inspect it.`,
                null,
                { code: 'manifest_too_large' }
            )
        }
        let parsed: unknown
        try {
            parsed = JSON.parse(Buffer.from(bytes).toString('utf8'))
        } catch {
            throw this.error(
                'unavailable',
                `The registry at '${this.host}' returned a manifest that is not JSON for '${repository}:${reference}'.`
            )
        }
        if (!isRecord(parsed)) {
            throw this.error(
                'unavailable',
                `The registry at '${this.host}' returned an unexpected manifest body for '${repository}:${reference}'.`
            )
        }
        const schemaMediaType =
            typeof parsed.mediaType === 'string' &&
            parsed.mediaType.trim().length > 0
                ? parsed.mediaType.trim()
                : null
        const headerType = response.headers.get('content-type')?.trim()
        const contentType =
            headerType !== undefined && headerType !== ''
                ? headerType
                : (schemaMediaType ?? 'application/octet-stream')
        const headerDigest = response.headers
            .get('docker-content-digest')
            ?.trim()
            .toLowerCase()
        const computedSha256 = digestOfBytes(bytes, 'sha256')
        let digest = computedSha256
        if (headerDigest !== undefined && headerDigest !== '') {
            if (!DIGEST.test(headerDigest)) {
                throw this.error(
                    'digest_mismatch',
                    `The registry at '${this.host}' answered a manifest for '${repository}:${reference}' with an invalid Docker-Content-Digest header.`,
                    null,
                    {
                        code: 'digest_header_mismatch',
                        stage: 'manifest',
                    }
                )
            }
            const algorithm = digestAlgorithm(headerDigest)
            if (algorithm === null) {
                throw this.error(
                    'digest_mismatch',
                    `The registry at '${this.host}' answered an unsupported manifest digest algorithm for '${repository}:${reference}'.`,
                    null,
                    {
                        code: 'digest_algorithm_unsupported',
                        stage: 'manifest',
                    }
                )
            }
            const computed = digestOfBytes(bytes, algorithm)
            if (computed !== headerDigest) {
                throw this.error(
                    'digest_mismatch',
                    `The manifest body for '${repository}:${reference}' does not match Docker-Content-Digest (${headerDigest}); refusing to trust or mutate it.`,
                    null,
                    {
                        code: 'digest_header_mismatch',
                        stage: 'manifest',
                    }
                )
            }
            digest = headerDigest
        }
        if (DIGEST.test(reference)) {
            const algorithm = digestAlgorithm(reference) ?? 'sha256'
            const computed = digestOfBytes(bytes, algorithm)
            if (computed !== reference) {
                throw this.error(
                    'digest_mismatch',
                    `The manifest bytes for '${repository}@${reference}' do not match the requested digest (computed ${computed}); refusing to trust or mutate it.`,
                    null,
                    {
                        code: 'manifest_digest_mismatch',
                        stage: 'manifest',
                    }
                )
            }
            digest = reference
        }
        return {
            digest,
            contentType,
            mediaType: mediaTypeOf(contentType),
            schemaMediaType,
            sizeBytes: bytes.byteLength,
            updatedAt: asIsoTimestamp(response.headers.get('last-modified')),
            bytes,
            document: parsed,
        }
    }

    /**
     * List unique manifests for a repository by walking one bounded tag page and
     * resolving each tag. A tag that disappears between listing and resolving is
     * skipped; auth/transport failures propagate instead of pretending empty.
     */
    async listManifests(input: {
        readonly repository: string
        readonly cursor?: string | undefined
        readonly limit?: number | undefined
    }): Promise<RegistryOciManifestListPage> {
        const repository = this.repository(input.repository)
        const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 50)))
        const page = await this.listTags({
            repository,
            cursor: input.cursor,
            limit,
        })
        const resolved = Array<RegistryOciManifestSummary | null>(
            page.tags.length
        ).fill(null)
        let next = 0
        const worker = async (): Promise<void> => {
            for (;;) {
                const index = next
                next += 1
                const tag = page.tags[index]
                if (tag === undefined) return
                try {
                    resolved[index] = await this.resolveManifest(
                        repository,
                        tag
                    )
                } catch (cause) {
                    if (
                        cause instanceof RegistryOciClientError &&
                        cause.kind === 'not_found'
                    ) {
                        continue
                    }
                    throw cause
                }
            }
        }
        await Promise.all(
            Array.from({ length: Math.min(5, page.tags.length) }, () =>
                worker()
            )
        )
        const byDigest = new Map<
            string,
            {
                digest: string
                mediaType: string | null
                schemaMediaType: string | null
                sizeBytes: number | null
                updatedAt: string | null
                tags: string[]
            }
        >()
        page.tags.forEach((tag, index) => {
            const entry = resolved[index] ?? null
            if (entry === null) return
            const existing = byDigest.get(entry.digest)
            if (existing === undefined) {
                byDigest.set(entry.digest, {
                    digest: entry.digest,
                    mediaType: entry.mediaType,
                    schemaMediaType: entry.schemaMediaType,
                    sizeBytes: entry.sizeBytes,
                    updatedAt: entry.updatedAt,
                    tags: [tag],
                })
            } else {
                existing.tags.push(tag)
            }
        })
        return {
            manifests: [...byDigest.values()],
            nextCursor: page.nextCursor,
        }
    }

    /** OCI referrers API for one digest. 404/405/501 means the registry does not expose it. */
    async getReferrers(
        repositoryInput: string,
        digestInput: string
    ): Promise<RegistryOciReferrers> {
        const repository = this.repository(repositoryInput)
        const digest = this.digest(digestInput)
        const response = await this.authorizedRequest(
            `/v2/${repository}/referrers/${encodeURIComponent(digest)}`,
            {
                headers: {
                    accept: 'application/vnd.oci.image.index.v1+json',
                },
            },
            `repository:${repository}:pull`
        )
        if (
            response.status === 404 ||
            response.status === 405 ||
            response.status === 501
        ) {
            return { supported: false, referrers: [] }
        }
        if (response.status === 401 || response.status === 403) {
            throw this.error(
                response.status === 401 ? 'unauthorized' : 'forbidden',
                `The registry at '${this.host}' refused the referrers lookup for '${repository}@${digest}' (${String(response.status)}).`,
                response.status
            )
        }
        if (!response.ok) {
            throw this.failure(response, 'the referrers answer')
        }
        const body = await this.readJson(response, 'the referrers answer')
        const manifests = Array.isArray(body.manifests)
            ? body.manifests.slice(0, MAX_REFERRERS)
            : []
        const referrers: RegistryOciReferrer[] = []
        for (const entry of manifests) {
            if (!isRecord(entry)) continue
            const digestValue =
                typeof entry.digest === 'string'
                    ? entry.digest.trim().toLowerCase()
                    : ''
            if (!DIGEST.test(digestValue)) continue
            referrers.push({
                digest: digestValue,
                mediaType:
                    typeof entry.mediaType === 'string'
                        ? entry.mediaType
                        : null,
                artifactType:
                    typeof entry.artifactType === 'string'
                        ? entry.artifactType
                        : null,
            })
        }
        return { supported: true, referrers }
    }

    /**
     * Resolve every tag in a bounded scan and return those pointing at `digest`.
     * `truncated` is true when the registry still had pages after MAX_TAG_SCAN:
     * the caller must refuse rather than assume exclusivity.
     */
    async findTagsSharingDigest(
        repositoryInput: string,
        digestInput: string,
        excludeTag: string | null = null
    ): Promise<{
        readonly checked: boolean
        readonly tags: string[]
        readonly scanned: number
    }> {
        const repository = this.repository(repositoryInput)
        const digest = this.digest(digestInput)
        const tags: string[] = []
        let scanned = 0
        let cursor: string | undefined
        for (;;) {
            const page = await this.listTags({
                repository,
                cursor,
                limit: MAX_TAGS_PER_PAGE,
            })
            const remaining = MAX_TAG_SCAN - scanned
            if (remaining <= 0) {
                return { checked: false, tags, scanned }
            }
            const batch = page.tags.slice(0, remaining)
            const matches = Array<string | null>(batch.length).fill(null)
            let next = 0
            const worker = async (): Promise<void> => {
                for (;;) {
                    const index = next
                    next += 1
                    const tag = batch[index]
                    if (tag === undefined) return
                    if (tag === excludeTag) continue
                    scanned += 1
                    try {
                        const manifest = await this.resolveManifest(
                            repository,
                            tag
                        )
                        if (manifest.digest === digest) matches[index] = tag
                    } catch (cause) {
                        if (
                            cause instanceof RegistryOciClientError &&
                            cause.kind === 'not_found'
                        ) {
                            continue
                        }
                        throw cause
                    }
                }
            }
            await Promise.all(
                Array.from({ length: Math.min(5, batch.length) }, () =>
                    worker()
                )
            )
            for (const match of matches) {
                if (match !== null && !tags.includes(match)) tags.push(match)
            }
            if (page.nextCursor === null) {
                return { checked: true, tags, scanned }
            }
            if (scanned >= MAX_TAG_SCAN) {
                return { checked: false, tags, scanned }
            }
            cursor = page.nextCursor
        }
    }

    /** `HEAD /v2/<repo>/blobs/<digest>`; 404 is false, auth/transport failures throw. */
    async blobExists(
        repositoryInput: string,
        digestInput: string
    ): Promise<boolean> {
        const repository = this.repository(repositoryInput)
        const digest = this.digest(digestInput)
        const response = await this.authorizedRequest(
            `/v2/${repository}/blobs/${encodeURIComponent(digest)}`,
            { method: 'HEAD' },
            `repository:${repository}:pull`
        )
        if (response.ok) return true
        if (response.status === 404) return false
        throw this.failure(response, 'the blob check')
    }

    /** Whether a child manifest digest exists in a repository. */
    async manifestExists(
        repositoryInput: string,
        digestInput: string
    ): Promise<boolean> {
        const repository = this.repository(repositoryInput)
        const digest = this.digest(digestInput)
        const response = await this.authorizedRequest(
            `/v2/${repository}/manifests/${encodeURIComponent(digest)}`,
            {
                method: 'HEAD',
                headers: { accept: MANIFEST_ACCEPT },
            },
            `repository:${repository}:pull`
        )
        if (response.ok) return true
        if (response.status === 404) return false
        if (response.status === 405) {
            try {
                await this.getManifest(repository, digest)
                return true
            } catch (cause) {
                if (
                    cause instanceof RegistryOciClientError &&
                    cause.kind === 'not_found'
                ) {
                    return false
                }
                throw cause
            }
        }
        throw this.failure(response, 'the manifest check')
    }

    /** PUT manifest bytes with the exact Content-Type and verify the digest after the write. */
    async putManifest(input: {
        readonly repository: string
        readonly tag: string
        readonly bytes: Uint8Array
        readonly contentType: string
        readonly expectedDigest: string
    }): Promise<void> {
        const repository = this.repository(input.repository)
        const tagResult = validateTag(input.tag)
        if (!tagResult.ok) throw this.error('invalid', tagResult.reason)
        const expected = this.digest(input.expectedDigest)
        const contentType = validateContentType(input.contentType)
        if (contentType === null) {
            throw this.error(
                'invalid',
                'A manifest PUT needs a valid Content-Type header.'
            )
        }
        if (input.bytes.byteLength > MAX_MANIFEST_BYTES) {
            throw this.error(
                'too_large',
                `Refusing to upload a manifest larger than ${String(MAX_MANIFEST_BYTES)} bytes.`,
                null,
                { code: 'manifest_too_large' }
            )
        }
        const response = await this.authorizedRequest(
            `/v2/${repository}/manifests/${encodeURIComponent(tagResult.value)}`,
            {
                method: 'PUT',
                headers: {
                    'content-type': contentType,
                },
                body: Buffer.from(input.bytes),
            },
            `repository:${repository}:pull,push`
        )
        if (!response.ok) {
            throw this.failure(response, 'the manifest upload')
        }
        const headerDigest = response.headers
            .get('docker-content-digest')
            ?.trim()
            .toLowerCase()
        if (
            headerDigest !== undefined &&
            headerDigest !== '' &&
            DIGEST.test(headerDigest) &&
            headerDigest !== expected
        ) {
            throw this.error(
                'digest_mismatch',
                `The registry stored tag '${repository}:${tagResult.value}' with digest ${headerDigest}, expected ${expected}; the write is not verified.`,
                null,
                {
                    code: 'post_write_digest_mismatch',
                    stage: 'after_put',
                }
            )
        }
        let verified: RegistryOciManifestSummary
        try {
            verified = await this.resolveManifest(repository, tagResult.value)
        } catch (cause) {
            if (
                cause instanceof RegistryOciClientError &&
                cause.kind === 'digest_mismatch'
            ) {
                throw this.error(
                    'digest_mismatch',
                    `The manifest was uploaded to '${repository}:${tagResult.value}' but post-write digest verification failed.`,
                    cause.status,
                    {
                        code: 'post_write_digest_mismatch',
                        stage: 'after_put',
                    }
                )
            }
            throw this.error(
                cause instanceof RegistryOciClientError
                    ? cause.kind === 'not_found'
                        ? 'unavailable'
                        : cause.kind
                    : 'unavailable',
                `The manifest was uploaded to '${repository}:${tagResult.value}' but post-write digest verification could not complete. Check the tag in the registry before retrying.`,
                cause instanceof RegistryOciClientError ? cause.status : null,
                {
                    code: 'post_write_verify_unavailable',
                    stage: 'after_put',
                }
            )
        }
        if (verified.digest !== expected) {
            throw this.error(
                'digest_mismatch',
                `The registry now resolves tag '${repository}:${tagResult.value}' to ${verified.digest}, expected ${expected}; post-write verification failed.`,
                null,
                {
                    code: 'post_write_digest_mismatch',
                    stage: 'after_put',
                }
            )
        }
    }

    /** OCI Distribution DELETE by digest; tag deletion resolves to a digest first. */
    async deleteManifestByDigest(
        repositoryInput: string,
        digestInput: string
    ): Promise<void> {
        const repository = this.repository(repositoryInput)
        const digest = this.digest(digestInput)
        const response = await this.authorizedRequest(
            `/v2/${repository}/manifests/${encodeURIComponent(digest)}`,
            { method: 'DELETE' },
            `repository:${repository}:pull,push`
        )
        if (response.ok) return
        if (response.status === 405) {
            throw this.error(
                'method_not_allowed',
                `The registry at '${this.host}' refuses manifest deletion for '${repository}@${digest}' (405 Method Not Allowed — likely immutable/read-only). Delete it in the registry console if the registry allows, or enable deletion there.`,
                405,
                { code: 'immutable' }
            )
        }
        throw this.failure(response, 'the manifest delete')
    }

    private throwIfManifestStatus(
        response: Response,
        repository: string,
        reference: string
    ): void {
        if (response.status === 401 || response.status === 403) {
            throw this.error(
                response.status === 401 ? 'unauthorized' : 'forbidden',
                `The registry at '${this.host}' refused the manifest for '${repository}:${reference}' (${String(response.status)}).`,
                response.status
            )
        }
        if (response.status === 404) {
            throw this.error(
                'not_found',
                `The registry does not know '${repository}:${reference}' (404).`,
                404
            )
        }
        if (response.status === 429) {
            throw this.failure(response, 'the manifest')
        }
    }

    private completeManifestHeaders(response: Response): boolean {
        const digest = response.headers
            .get('docker-content-digest')
            ?.trim()
            .toLowerCase()
        return (
            digest !== undefined &&
            DIGEST.test(digest) &&
            contentLength(response.headers.get('content-length')) !== null
        )
    }

    private async authorizedRequest(
        path: string,
        init: RequestInit,
        scope: string | null
    ): Promise<Response> {
        const url = `${this.baseUrl}${path}`
        let response = await this.send(url, init, this.basic)
        if (response.status !== 401) return response
        const challenge = parseChallenge(
            response.headers.get('www-authenticate')
        )
        if (challenge?.scheme !== 'bearer') return response
        const token = await this.token(challenge, scope, false)
        response = await this.send(url, init, `Bearer ${token}`)
        if (response.status !== 401) return response
        const retryChallenge = parseChallenge(
            response.headers.get('www-authenticate')
        )
        if (retryChallenge?.scheme !== 'bearer') return response
        const refreshed = await this.token(retryChallenge, scope, true)
        return this.send(url, init, `Bearer ${refreshed}`)
    }

    private async token(
        challenge: { params: Record<string, string | undefined> },
        scope: string | null,
        forceRefresh: boolean
    ): Promise<string> {
        const realm = challenge.params.realm
        if (realm === undefined || realm.trim() === '') {
            throw this.error(
                'unauthorized',
                `The registry at '${this.host}' requires a bearer token but named no realm.`
            )
        }
        const requestedScope = challenge.params.scope ?? scope
        const cacheKey = `${realm}|${challenge.params.service ?? ''}|${requestedScope ?? ''}`
        if (!forceRefresh) {
            const cached = this.tokens.get(cacheKey)
            if (
                cached !== undefined &&
                (cached.expiresAt === null ||
                    cached.expiresAt > Date.now() + 1000)
            ) {
                return cached.token
            }
        } else {
            this.tokens.delete(cacheKey)
        }
        let url: URL
        try {
            url = new URL(realm, this.baseUrl)
        } catch {
            throw this.error(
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
                method: 'GET',
                headers: {
                    ...(this.basic === null
                        ? {}
                        : { authorization: this.basic }),
                    'user-agent': USER_AGENT,
                    accept: 'application/json',
                },
                signal: AbortSignal.timeout(this.timeoutMs),
            })
        } catch (cause) {
            const timedOut =
                cause instanceof Error &&
                (cause.name === 'TimeoutError' || cause.name === 'AbortError')
            throw this.error(
                timedOut ? 'timeout' : 'unavailable',
                timedOut
                    ? `The token endpoint of '${this.host}' timed out after ${String(this.timeoutMs)} ms. Check registry reachability and retry.`
                    : `Could not reach the token endpoint of '${this.host}'. Check registry host DNS/TLS/reachability and retry.`,
                null,
                { code: timedOut ? 'timeout' : 'unavailable' }
            )
        }
        if (response.status === 401 || response.status === 403) {
            throw this.error(
                response.status === 401 ? 'unauthorized' : 'forbidden',
                `The token endpoint for '${this.host}' refused the stored credential (${String(response.status)}). Update the registry credential in Settings → Registries or use the registry console.`,
                response.status
            )
        }
        if (!response.ok) {
            throw this.error(
                'unavailable',
                `The token endpoint for '${this.host}' answered ${String(response.status)}.`,
                response.status
            )
        }
        const body = await this.readJson(
            response,
            'the registry token endpoint'
        )
        const token =
            typeof body.token === 'string' && body.token.length > 0
                ? body.token
                : typeof body.access_token === 'string' &&
                    body.access_token.length > 0
                  ? body.access_token
                  : null
        if (token === null) {
            throw this.error(
                'unavailable',
                `The token endpoint for '${this.host}' returned no token.`,
                null,
                { code: 'token_missing' }
            )
        }
        const expiresIn =
            typeof body.expires_in === 'number' && body.expires_in > 0
                ? body.expires_in
                : null
        this.tokens.set(cacheKey, {
            token,
            expiresAt:
                expiresIn === null ? null : Date.now() + expiresIn * 1000,
        })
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
            const timedOut =
                cause instanceof Error &&
                (cause.name === 'TimeoutError' || cause.name === 'AbortError')
            const message = timedOut
                ? `The registry at '${this.host}' did not answer within ${String(this.timeoutMs)} ms. Check registry host reachability/TLS and retry.`
                : `Could not reach the registry at '${this.host}': ${
                      cause instanceof Error ? cause.message : String(cause)
                  }. Check registry host DNS/TLS/reachability and retry.`
            throw this.error(
                timedOut ? 'timeout' : 'unavailable',
                message,
                null,
                { code: timedOut ? 'timeout' : 'unavailable' }
            )
        }
    }

    private async readJson(
        response: Response,
        what: string
    ): Promise<Record<string, unknown>> {
        let text: string
        try {
            text = await response.text()
        } catch {
            throw this.error(
                'unavailable',
                `The registry at '${this.host}' answered ${what} with an unreadable body.`
            )
        }
        if (text.length > MAX_MANIFEST_BYTES) {
            throw this.error(
                'too_large',
                `The registry at '${this.host}' answered ${what} with an oversized body.`,
                null,
                { code: 'response_too_large' }
            )
        }
        let parsed: unknown
        try {
            parsed = JSON.parse(text)
        } catch {
            throw this.error(
                'unavailable',
                `The registry at '${this.host}' answered ${what} with unreadable JSON.`
            )
        }
        if (!isRecord(parsed)) {
            throw this.error(
                'unavailable',
                `The registry at '${this.host}' answered ${what} with an unexpected body.`
            )
        }
        return parsed
    }

    private failure(response: Response, what: string): RegistryOciClientError {
        if (response.status === 401) {
            return this.error(
                'unauthorized',
                `The registry at '${this.host}' refused the stored credential for ${what} (401). Update the registry credential in Settings → Registries or use the registry console.`,
                401
            )
        }
        if (response.status === 403) {
            return this.error(
                'forbidden',
                `The registry at '${this.host}' refused ${what} (403). The stored credential lacks permission or the action is blocked by a registry policy; use the registry console or a credential with write access.`,
                403
            )
        }
        if (response.status === 404) {
            return this.error(
                'not_found',
                `The registry at '${this.host}' does not know ${what} (404).`,
                404
            )
        }
        if (response.status === 405) {
            return this.error(
                'method_not_allowed',
                `The registry at '${this.host}' does not allow ${what} (405 Method Not Allowed).`,
                405,
                { code: 'method_not_allowed' }
            )
        }
        if (response.status === 429) {
            const retryAfterSeconds = parseRetryAfter(
                response.headers.get('retry-after')
            )
            return this.error(
                'rate_limited',
                `The registry at '${this.host}' rate-limited ${what} (429)${
                    retryAfterSeconds === null
                        ? ''
                        : `; retry after ${String(retryAfterSeconds)} second(s)`
                }.`,
                429,
                {
                    code: 'rate_limited',
                    retryAfterSeconds,
                }
            )
        }
        if (response.status >= 400 && response.status < 500) {
            return this.error(
                'invalid',
                `The registry at '${this.host}' refused ${what} (${String(response.status)}).`,
                response.status
            )
        }
        return this.error(
            'unavailable',
            `The registry at '${this.host}' answered ${what} with ${String(response.status)}. Check registry availability and retry.`,
            response.status
        )
    }
}

/** Exported for the service's copy/manifest safety checks. */
export { extractManifestReferences }
