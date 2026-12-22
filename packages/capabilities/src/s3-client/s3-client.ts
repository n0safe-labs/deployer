/**
 * A minimal S3-compatible client: object PUT, GET, HEAD, DELETE and ListObjectsV2, plus the
 * bucket administration surface a managed object store needs (create/delete/head/list buckets,
 * CORS, lifecycle and presigned URLs) over SigV4.
 *
 * There is no AWS SDK dependency. The signing key is the same WebCrypto implementation the
 * Secrets Manager provider uses (`aws-sigv4.ts`), generalised to any method and payload. Bodies are
 * bounded byte arrays — the backup services already cap an archive at 64 MiB — so the client does
 * not add a streaming abstraction that would be unused. Presigned URLs are signed by the query
 * parameter algorithm, implemented here because it needs the signing key, not the header signer.
 *
 * The client never logs or returns credentials. Errors name the operation, the key and the HTTP
 * status plus a bounded S3 error code/message; the Authorization header and secret key stay out of
 * every message.
 */

import { trimTrailingSlash } from '@deployer/shared-utils/strings'

import {
    EMPTY_PAYLOAD_SHA256,
    amzDateOf,
    awsUrlEncode,
    canonicalQuery,
    canonicalUri,
    sha256Hex,
    signAwsV4Request,
    type AwsCredentials,
} from '../aws-sigv4'

export type S3Credentials = AwsCredentials

export type S3FetchBodyReader = {
    read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array }>
    cancel?(reason?: unknown): Promise<void>
    releaseLock?(): void
}

export type S3FetchBody = {
    getReader(): S3FetchBodyReader
    cancel?(reason?: unknown): Promise<void>
}

export type S3FetchResponse = {
    readonly ok: boolean
    readonly status: number
    readonly headers?: { get(name: string): string | null }
    /** Response body stream when the transport exposes one; null/absent falls back to arrayBuffer(). */
    readonly body?: S3FetchBody | null
    text(): Promise<string>
    arrayBuffer(): Promise<ArrayBuffer>
}

export type S3FetchInit = {
    readonly method: string
    readonly headers: Record<string, string>
    readonly body?: Uint8Array
}

export type S3Fetch = (
    url: string,
    init: S3FetchInit
) => Promise<S3FetchResponse>

/** What every S3 request needs; a bucket-scoped client adds the bucket and prefix. */
export type S3ServiceConfig = {
    /** Origin and optional base path, e.g. `https://s3.example.com` or `http://minio:9000`. */
    readonly endpoint: string
    readonly region: string
    readonly credentials: AwsCredentials
    readonly fetch?: S3Fetch
    readonly now?: () => Date
}

export type S3ClientConfig = S3ServiceConfig & {
    readonly bucket: string
    /** Optional key prefix without a leading slash. */
    readonly prefix?: string
    /** `true` addresses `<endpoint>/<bucket>/<key>`; `false` uses `<bucket>.<endpoint>/<key>`. */
    readonly forcePathStyle?: boolean
}

export type S3ObjectMetadata = {
    readonly key: string
    readonly sizeBytes: number | null
    readonly etag: string | null
    readonly sha256: string | null
    readonly contentType: string | null
}

export type S3Object = S3ObjectMetadata & {
    readonly body: Uint8Array
}

export type S3ListedObject = {
    readonly key: string
    readonly sizeBytes: number
    readonly etag: string | null
}

/** What `listAllObjects` could read before its cap; `truncated` says whether objects remain. */
export type S3ObjectListing = {
    readonly objects: readonly S3ListedObject[]
    readonly sizeBytes: number
    readonly truncated: boolean
}

/** One bounded page of ListObjectsV2, optionally grouped by a delimiter. */
export type S3ListObjectsPageInput = {
    readonly prefix?: string
    /** Group keys sharing this delimiter (typically `/`) into `commonPrefixes`. */
    readonly delimiter?: string
    readonly continuationToken?: string | null
    /** Page size, 1-1000 (S3's own maximum). */
    readonly maxKeys?: number
}

export type S3ListObjectsPage = {
    readonly objects: readonly S3ListedObject[]
    readonly commonPrefixes: readonly string[]
    readonly nextContinuationToken: string | null
    readonly isTruncated: boolean
}

export type S3BucketHealth =
    | { readonly healthy: true }
    | { readonly healthy: false; readonly reason: string }

export type S3BucketProbe = {
    readonly exists: boolean
    readonly status: number
    /** A bounded, credential-free sentence for a non-2xx/404 answer. */
    readonly reason: string | null
}

export type S3PresignedUrl = {
    readonly url: string
    readonly method: 'GET' | 'PUT'
    readonly expiresAt: string
    /** Headers the uploader must send with a presigned PUT (the content type is not signed). */
    readonly headers: Readonly<Record<string, string>>
}

export type S3CorsMethod = 'GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD'

export type S3CorsRule = {
    readonly id?: string
    readonly allowedOrigins: readonly string[]
    readonly allowedMethods: readonly S3CorsMethod[]
    readonly allowedHeaders?: readonly string[]
    readonly exposeHeaders?: readonly string[]
    readonly maxAgeSeconds?: number
}

export type S3LifecycleRule = {
    readonly id?: string
    readonly prefix?: string
    readonly enabled?: boolean
    /** Objects expire this many days after creation. */
    readonly expirationDays: number
}

export type S3BucketSummary = {
    readonly name: string
    readonly creationDate: string | null
}

export const S3_MAX_PRESIGN_SECONDS = 604_800
export const S3_MIN_PRESIGN_SECONDS = 1

/** A bound on every XML response the client parses, so a hostile endpoint cannot balloon memory. */
const MAX_XML_RESPONSE_CHARS = 4 * 1024 * 1024
const MAX_LIST_PAGE_KEYS = 1000
const DEFAULT_MAX_LISTED_OBJECTS = 50_000
const MAX_LISTED_OBJECTS = 100_000
const MAX_CORS_RULES = 100
const MAX_LIFECYCLE_RULES = 100

export class S3RequestError extends Error {
    constructor(
        readonly method: string,
        readonly key: string,
        readonly status: number,
        readonly code: string | null,
        detail: string
    ) {
        super(
            `S3 ${method} '${key}' failed (HTTP ${String(status)}${code === null ? '' : ` ${code}`})${detail === '' ? '' : `: ${detail}`}`
        )
        this.name = 'S3RequestError'
    }

    /** 404 is the only status a caller may treat as "absent" without guessing. */
    get notFound(): boolean {
        return this.status === 404
    }
}

/** A GET body exceeded the caller's byte cap; the client aborted the read. */
export class S3ObjectTooLargeError extends Error {
    constructor(
        readonly key: string,
        readonly maxBytes: number,
        readonly observedBytes: number | null
    ) {
        super(
            `S3 GET '${key}' exceeds the ${String(maxBytes)} byte read limit${observedBytes === null ? '' : ` (reported ${String(observedBytes)} bytes)`}`
        )
        this.name = 'S3ObjectTooLargeError'
    }
}

export type S3Client = ReturnType<typeof createS3Client>
export type S3ServiceClient = ReturnType<typeof createS3ServiceClient>

type Transport = {
    readonly endpoint: URL
    readonly region: string
    readonly credentials: AwsCredentials
    readonly http: S3Fetch
    readonly now: () => Date
    readonly request: (input: {
        readonly method: string
        readonly url: URL
        readonly headers: Record<string, string>
        readonly body?: Uint8Array
        readonly payloadHash: string
        readonly key: string
    }) => Promise<S3FetchResponse>
}

function createTransport(config: S3ServiceConfig): Transport {
    const endpoint = parseEndpoint(config.endpoint)
    const region = config.region.trim()
    if (!/^[a-z0-9-]+$/.test(region)) {
        throw new TypeError(
            'S3 client: region must contain only lowercase letters, digits and dashes'
        )
    }
    const http = config.fetch ?? defaultFetch
    const now = config.now ?? (() => new Date())

    const sign = async (input: {
        readonly method: string
        readonly url: URL
        readonly headers: Record<string, string>
        readonly body?: Uint8Array
        readonly payloadHash: string
    }): Promise<Record<string, string>> =>
        signAwsV4Request({
            url: input.url.toString(),
            method: input.method,
            headers: {
                ...input.headers,
                'x-amz-content-sha256': input.payloadHash,
            },
            ...(input.body === undefined ? {} : { body: input.body }),
            payloadHash: input.payloadHash,
            region,
            service: 's3',
            credentials: config.credentials,
            date: now(),
        })

    const request: Transport['request'] = async (input) => {
        const headers = await sign(input)
        try {
            return await http(input.url.toString(), {
                method: input.method,
                headers,
                ...(input.body === undefined ? {} : { body: input.body }),
            })
        } catch (cause) {
            throw new S3RequestError(
                input.method,
                input.key,
                0,
                null,
                cause instanceof Error ? cause.message : String(cause)
            )
        }
    }

    return {
        endpoint,
        region,
        credentials: config.credentials,
        http,
        now,
        request,
    }
}

/** A client for ONE bucket: object operations plus that bucket's CORS/lifecycle/health. */
export function createS3Client(config: S3ClientConfig) {
    const transport = createTransport(config)
    const { endpoint, region, credentials, now, request } = transport
    const bucket = assertBucket(config.bucket)
    const prefix = normalizePrefix(config.prefix ?? '')
    const forcePathStyle = config.forcePathStyle ?? false
    const bucketUrl = bucketUrlFor(endpoint, bucket, forcePathStyle)

    const objectKey = (key: string): string => {
        const clean = key.replace(/^\/+/, '')
        return prefix === '' ? clean : `${prefix}/${clean}`
    }

    const objectUrl = (key: string): URL => {
        const url = new URL(bucketUrl)
        url.pathname = joinPath(url.pathname, encodeKey(key))
        return url
    }

    const putObject = async (
        key: string,
        body: Uint8Array,
        options: {
            readonly contentType?: string
            readonly sha256?: string
            readonly metadata?: Readonly<Record<string, string>>
        } = {}
    ): Promise<S3ObjectMetadata> => {
        const fullKey = objectKey(key)
        const payloadHash = options.sha256 ?? (await sha256Hex(body))
        const headers: Record<string, string> = {
            'content-type': options.contentType ?? 'application/octet-stream',
            'x-amz-content-sha256': payloadHash,
            ...(options.sha256 === undefined
                ? {}
                : { 'x-amz-meta-sha256': options.sha256 }),
        }
        for (const [name, value] of Object.entries(options.metadata ?? {})) {
            if (value !== '')
                headers[`x-amz-meta-${name.toLowerCase()}`] = value
        }
        const url = objectUrl(fullKey)
        const response = await request({
            method: 'PUT',
            url,
            headers,
            body,
            payloadHash,
            key: fullKey,
        })
        if (!response.ok) throw await requestError('PUT', fullKey, response)
        return {
            key: fullKey,
            sizeBytes: body.byteLength,
            etag: stripEtag(header(response, 'etag')),
            sha256: options.sha256 ?? payloadHash,
            contentType: options.contentType ?? 'application/octet-stream',
        }
    }

    const headObject = async (
        key: string
    ): Promise<S3ObjectMetadata | null> => {
        const fullKey = objectKey(key)
        const url = objectUrl(fullKey)
        const response = await request({
            method: 'HEAD',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: fullKey,
        })
        if (response.status === 404) return null
        if (!response.ok) throw await requestError('HEAD', fullKey, response)
        return {
            key: fullKey,
            sizeBytes: sizeHeader(response),
            etag: stripEtag(header(response, 'etag')),
            sha256:
                header(response, 'x-amz-meta-sha256') ??
                header(response, 'x-amz-meta-SHA256'),
            contentType: header(response, 'content-type'),
        }
    }

    const getObject = async (
        key: string,
        options: { readonly maxBytes?: number } = {}
    ): Promise<S3Object | null> => {
        const maxBytes = options.maxBytes
        if (
            maxBytes !== undefined &&
            (!Number.isSafeInteger(maxBytes) || maxBytes < 0)
        ) {
            throw new TypeError(
                'S3 client: getObject maxBytes must be a non-negative integer'
            )
        }
        const fullKey = objectKey(key)
        const url = objectUrl(fullKey)
        const response = await request({
            method: 'GET',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: fullKey,
        })
        if (response.status === 404) return null
        if (!response.ok) throw await requestError('GET', fullKey, response)
        const body =
            maxBytes === undefined
                ? new Uint8Array(await response.arrayBuffer())
                : await readBoundedBody(response, fullKey, maxBytes)
        return {
            key: fullKey,
            body,
            sizeBytes: body.byteLength,
            etag: stripEtag(header(response, 'etag')),
            sha256: header(response, 'x-amz-meta-sha256'),
            contentType: header(response, 'content-type'),
        }
    }

    const deleteObject = async (
        key: string,
        options: { readonly ifMatch?: string } = {}
    ): Promise<boolean> => {
        const fullKey = objectKey(key)
        const url = objectUrl(fullKey)
        const ifMatch = normalizeIfMatch(options.ifMatch)
        const response = await request({
            method: 'DELETE',
            url,
            headers: ifMatch === null ? {} : { 'if-match': ifMatch },
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: fullKey,
        })
        if (response.status === 404) return false
        if (!response.ok) throw await requestError('DELETE', fullKey, response)
        return true
    }

    const listPage = async (
        listPrefix: string,
        continuationToken: string | null
    ): Promise<{
        objects: S3ListedObject[]
        nextToken: string | null
    }> => {
        const basePrefix = normalizePrefix(listPrefix)
        const fullPrefix =
            prefix === ''
                ? basePrefix
                : basePrefix === ''
                  ? `${prefix}/`
                  : `${prefix}/${basePrefix}`
        const url = new URL(bucketUrl)
        url.searchParams.set('list-type', '2')
        url.searchParams.set('prefix', fullPrefix)
        if (continuationToken !== null) {
            url.searchParams.set('continuation-token', continuationToken)
        }
        const response = await request({
            method: 'GET',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/`,
        })
        if (!response.ok) {
            throw await requestError('GET', `${bucket}/?list-type=2`, response)
        }
        const xml = boundedText(await response.text())
        const truncation = xmlTag(xml, 'IsTruncated') === 'true'
        const next = truncation ? xmlTag(xml, 'NextContinuationToken') : null
        return {
            objects: xmlObjects(xml),
            nextToken: next === null || next === '' ? null : next,
        }
    }

    /** One ListObjectsV2 page: bounded, delimiter-aware, with explicit continuation state. */
    const listObjectsPage = async (
        input: S3ListObjectsPageInput = {}
    ): Promise<S3ListObjectsPage> => {
        const basePrefix = normalizePrefix(input.prefix ?? '')
        const fullPrefix =
            prefix === ''
                ? basePrefix
                : basePrefix === ''
                  ? `${prefix}/`
                  : `${prefix}/${basePrefix}`
        const delimiter = normalizeDelimiter(input.delimiter)
        const maxKeys = clampMaxKeys(input.maxKeys)
        const token = normalizeContinuationToken(input.continuationToken)
        const url = new URL(bucketUrl)
        url.searchParams.set('list-type', '2')
        url.searchParams.set('prefix', fullPrefix)
        if (delimiter !== null) url.searchParams.set('delimiter', delimiter)
        if (token !== null) url.searchParams.set('continuation-token', token)
        url.searchParams.set('max-keys', String(maxKeys))
        const response = await request({
            method: 'GET',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/`,
        })
        if (!response.ok) {
            throw await requestError('GET', `${bucket}/?list-type=2`, response)
        }
        const xml = boundedText(await response.text())
        const isTruncated = xmlTag(xml, 'IsTruncated') === 'true'
        const next = isTruncated ? xmlTag(xml, 'NextContinuationToken') : null
        return {
            objects: xmlObjects(xml, maxKeys),
            commonPrefixes: xmlCommonPrefixes(xml, maxKeys),
            nextContinuationToken:
                next === null || next === '' ? null : next.slice(0, 2048),
            isTruncated,
        }
    }

    const listObjects = async (
        listPrefix: string
    ): Promise<S3ListedObject[]> => {
        const objects: S3ListedObject[] = []
        let token: string | null = null
        do {
            const page = await listPage(listPrefix, token)
            objects.push(...page.objects)
            token = page.nextToken
        } while (token !== null)
        return objects
    }

    /**
     * Every object under a prefix, up to a hard cap. The cap is per call, not per page: a caller
     * that needs an exact total must treat `truncated: true` as "at least this much", never as
     * the whole bucket.
     */
    const listAllObjects = async (
        listPrefix = '',
        options: { readonly maxObjects?: number } = {}
    ): Promise<S3ObjectListing> => {
        const maxObjects = clampMaxObjects(options.maxObjects)
        const objects: S3ListedObject[] = []
        let sizeBytes = 0
        let token: string | null = null
        let truncated = false
        do {
            const page = await listPage(listPrefix, token)
            for (const object of page.objects) {
                if (objects.length >= maxObjects) {
                    truncated = true
                    break
                }
                objects.push(object)
                sizeBytes += object.sizeBytes
            }
            if (truncated) break
            token = page.nextToken
            if (token === null && page.objects.length === MAX_LIST_PAGE_KEYS) {
                // A full page with no token is a broken/flat response; stop rather than loop.
                break
            }
        } while (token !== null)
        return { objects, sizeBytes, truncated }
    }

    const checkHealth = async (): Promise<S3BucketHealth> => {
        const response = await request({
            method: 'HEAD',
            url: new URL(bucketUrl),
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/`,
        })
        if (response.ok) return { healthy: true }
        const error = await requestError('HEAD', `${bucket}/`, response)
        return {
            healthy: false,
            reason: safeErrorText(error),
        }
    }

    const probeBucket = async (): Promise<S3BucketProbe> => {
        const response = await request({
            method: 'HEAD',
            url: new URL(bucketUrl),
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/`,
        })
        if (response.ok)
            return { exists: true, status: response.status, reason: null }
        if (response.status === 404)
            return { exists: false, status: 404, reason: null }
        const error = await requestError('HEAD', `${bucket}/`, response)
        return {
            exists: false,
            status: response.status,
            reason: safeErrorText(error),
        }
    }

    const putBucketCors = async (
        rules: readonly S3CorsRule[]
    ): Promise<void> => {
        const body = buildCorsXml(rules)
        const url = bucketOperationUrl(bucketUrl, 'cors')
        const payloadHash = await sha256Hex(body)
        const response = await request({
            method: 'PUT',
            url,
            headers: { 'content-type': 'application/xml' },
            body: encoder.encode(body),
            payloadHash,
            key: `${bucket}/?cors`,
        })
        if (!response.ok)
            throw await requestError('PUT', `${bucket}/?cors`, response)
    }

    const getBucketCors = async (): Promise<S3CorsRule[] | null> => {
        const url = bucketOperationUrl(bucketUrl, 'cors')
        const response = await request({
            method: 'GET',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/?cors`,
        })
        if (response.status === 404) return null
        if (!response.ok)
            throw await requestError('GET', `${bucket}/?cors`, response)
        return parseCorsXml(boundedText(await response.text()))
    }

    const deleteBucketCors = async (): Promise<void> => {
        const url = bucketOperationUrl(bucketUrl, 'cors')
        const response = await request({
            method: 'DELETE',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/?cors`,
        })
        if (response.status === 404) return
        if (!response.ok)
            throw await requestError('DELETE', `${bucket}/?cors`, response)
    }

    const putBucketLifecycle = async (
        rules: readonly S3LifecycleRule[]
    ): Promise<void> => {
        const body = buildLifecycleXml(rules)
        const url = bucketOperationUrl(bucketUrl, 'lifecycle')
        const payloadHash = await sha256Hex(body)
        const response = await request({
            method: 'PUT',
            url,
            headers: { 'content-type': 'application/xml' },
            body: encoder.encode(body),
            payloadHash,
            key: `${bucket}/?lifecycle`,
        })
        if (!response.ok)
            throw await requestError('PUT', `${bucket}/?lifecycle`, response)
    }

    const getBucketLifecycle = async (): Promise<S3LifecycleRule[] | null> => {
        const url = bucketOperationUrl(bucketUrl, 'lifecycle')
        const response = await request({
            method: 'GET',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/?lifecycle`,
        })
        if (response.status === 404) return null
        if (!response.ok)
            throw await requestError('GET', `${bucket}/?lifecycle`, response)
        return parseLifecycleXml(boundedText(await response.text()))
    }

    const deleteBucketLifecycle = async (): Promise<void> => {
        const url = bucketOperationUrl(bucketUrl, 'lifecycle')
        const response = await request({
            method: 'DELETE',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/?lifecycle`,
        })
        if (response.status === 404) return
        if (!response.ok)
            throw await requestError('DELETE', `${bucket}/?lifecycle`, response)
    }

    const presign = async (input: {
        readonly method: 'GET' | 'PUT'
        readonly key: string
        readonly expiresSeconds: number
    }): Promise<S3PresignedUrl> => {
        const expiresSeconds = assertPresignExpiry(input.expiresSeconds)
        const fullKey = objectKey(input.key)
        const url = objectUrl(fullKey)
        const signedAt = now()
        const amzDate = amzDateOf(signedAt)
        const dateStamp = amzDate.slice(0, 8)
        const scope = `${dateStamp}/${region}/s3/aws4_request`
        url.searchParams.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256')
        url.searchParams.set(
            'X-Amz-Credential',
            `${credentials.accessKeyId}/${scope}`
        )
        url.searchParams.set('X-Amz-Date', amzDate)
        url.searchParams.set('X-Amz-Expires', String(expiresSeconds))
        url.searchParams.set('X-Amz-SignedHeaders', 'host')
        const sessionToken = credentials.sessionToken?.trim()
        if (sessionToken !== undefined && sessionToken.length > 0) {
            url.searchParams.set('X-Amz-Security-Token', sessionToken)
        }

        const canonicalRequest = [
            input.method,
            canonicalUri(url),
            canonicalQuery(url),
            `host:${url.host}\n`,
            'host',
            'UNSIGNED-PAYLOAD',
        ].join('\n')
        const stringToSign = [
            'AWS4-HMAC-SHA256',
            amzDate,
            scope,
            await sha256Hex(canonicalRequest),
        ].join('\n')
        const signingKey = await deriveSigningKey(
            credentials.secretAccessKey,
            dateStamp,
            region,
            's3'
        )
        const signature = hex(await hmacSha256(signingKey, stringToSign))
        url.searchParams.set('X-Amz-Signature', signature)

        return {
            url: url.toString(),
            method: input.method,
            expiresAt: new Date(
                signedAt.getTime() + expiresSeconds * 1000
            ).toISOString(),
            headers: {},
        }
    }

    const presignGetObject = (key: string, expiresSeconds: number) =>
        presign({ method: 'GET', key, expiresSeconds })

    const presignPutObject = async (
        key: string,
        expiresSeconds: number,
        contentType?: string
    ): Promise<S3PresignedUrl> => {
        const signed = await presign({ method: 'PUT', key, expiresSeconds })
        const headers: Record<string, string> = {}
        if (contentType !== undefined) headers['content-type'] = contentType
        return { ...signed, headers }
    }

    return {
        bucket,
        prefix,
        publicLocation: `s3://${bucket}${prefix === '' ? '' : `/${prefix}`}`,
        objectKey,
        putObject,
        getObject,
        headObject,
        deleteObject,
        listObjectsPage,
        listObjects,
        listAllObjects,
        checkHealth,
        probeBucket,
        // Bucket administration scoped to THIS bucket.
        putBucketCors,
        getBucketCors,
        deleteBucketCors,
        putBucketLifecycle,
        getBucketLifecycle,
        deleteBucketLifecycle,
        presignGetObject,
        presignPutObject,
    }
}

/** A client for the SERVICE root: bucket administration and bucket listing only. */
export function createS3ServiceClient(config: S3ServiceConfig) {
    const transport = createTransport(config)
    const { endpoint, now, request } = transport
    const forcePathStyle = true

    const createBucket = async (
        name: string,
        options: {
            readonly region?: string
            readonly forcePathStyle?: boolean
        } = {}
    ): Promise<void> => {
        const bucket = assertBucket(name)
        const pathStyle = options.forcePathStyle ?? forcePathStyle
        const url = bucketUrlFor(endpoint, bucket, pathStyle)
        const createRegion = (options.region ?? transport.region).trim()
        const body =
            createRegion === 'us-east-1'
                ? undefined
                : encoder.encode(
                      `<CreateBucketConfiguration xmlns="${S3_XML_NAMESPACE}">` +
                          `<LocationConstraint>${xmlEscape(createRegion)}</LocationConstraint>` +
                          `</CreateBucketConfiguration>`
                  )
        const payloadHash =
            body === undefined ? EMPTY_PAYLOAD_SHA256 : await sha256Hex(body)
        const response = await request({
            method: 'PUT',
            url,
            headers:
                body === undefined ? {} : { 'content-type': 'application/xml' },
            ...(body === undefined ? {} : { body }),
            payloadHash,
            key: `${bucket}/`,
        })
        if (!response.ok)
            throw await requestError('PUT', `${bucket}/`, response)
    }

    const deleteBucket = async (name: string): Promise<boolean> => {
        const bucket = assertBucket(name)
        const response = await request({
            method: 'DELETE',
            url: bucketUrlFor(endpoint, bucket, forcePathStyle),
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/`,
        })
        if (response.status === 404) return false
        if (!response.ok)
            throw await requestError('DELETE', `${bucket}/`, response)
        return true
    }

    const headBucket = async (name: string): Promise<S3BucketProbe> => {
        const bucket = assertBucket(name)
        const response = await request({
            method: 'HEAD',
            url: bucketUrlFor(endpoint, bucket, forcePathStyle),
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: `${bucket}/`,
        })
        if (response.ok)
            return { exists: true, status: response.status, reason: null }
        if (response.status === 404)
            return { exists: false, status: 404, reason: null }
        const error = await requestError('HEAD', `${bucket}/`, response)
        return {
            exists: false,
            status: response.status,
            reason: safeErrorText(error),
        }
    }

    const listBuckets = async (): Promise<S3BucketSummary[]> => {
        const url = new URL(endpoint)
        const response = await request({
            method: 'GET',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: '/',
        })
        if (!response.ok) throw await requestError('GET', '/', response)
        return parseBucketsXml(boundedText(await response.text()))
    }

    return {
        endpoint: endpoint.toString(),
        createBucket,
        deleteBucket,
        headBucket,
        listBuckets,
        now,
    }
}

/** The name the buckets module uses internally; the bucket-scoped factory, spelled out. */
export const createS3ClientForBucket = createS3Client

// ── URLs / paths ────────────────────────────────────────────────────────────

function parseEndpoint(value: string): URL {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        throw new TypeError('S3 client: endpoint must be an http(s) URL')
    }
    if (
        (url.protocol !== 'http:' && url.protocol !== 'https:') ||
        url.username !== '' ||
        url.password !== '' ||
        url.search !== '' ||
        url.hash !== ''
    ) {
        throw new TypeError(
            'S3 client: endpoint must be an http(s) URL without credentials, query or fragment'
        )
    }
    return url
}

function assertBucket(bucket: string): string {
    const value = bucket.trim()
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value)) {
        throw new TypeError(
            'S3 client: bucket must be 3-63 lowercase letters, digits, dots or dashes'
        )
    }
    return value
}

export function normalizePrefix(prefix: string): string {
    return trimTrailingSlash(prefix.trim().replace(/^\/+/, ''))
        .split('/')
        .filter(
            (segment) => segment !== '' && segment !== '.' && segment !== '..'
        )
        .join('/')
}

function bucketUrlFor(
    endpoint: URL,
    bucket: string,
    forcePathStyle: boolean
): URL {
    if (forcePathStyle) {
        const url = new URL(endpoint)
        url.pathname = joinPath(url.pathname, bucket)
        return url
    }
    const url = new URL(endpoint)
    url.hostname = `${bucket}.${url.hostname}`
    return url
}

function bucketOperationUrl(bucketUrl: URL, operation: string): URL {
    const url = new URL(bucketUrl)
    url.searchParams.set(operation, '')
    return url
}

function joinPath(base: string, suffix: string): string {
    const left = trimTrailingSlash(base)
    const right = suffix.replace(/^\/+/, '')
    return `${left}/${right}`.replace(/\/{2,}/g, '/')
}

function encodeKey(key: string): string {
    return key
        .replace(/^\/+/, '')
        .split('/')
        .map((segment) => awsUrlEncode(segment))
        .join('/')
}

// ── response helpers ────────────────────────────────────────────────────────

function header(response: S3FetchResponse, name: string): string | null {
    return response.headers?.get(name) ?? null
}

function sizeHeader(response: S3FetchResponse): number | null {
    const raw = header(response, 'content-length')
    if (raw === null || !/^\d+$/.test(raw)) return null
    const value = Number(raw)
    return Number.isSafeInteger(value) ? value : null
}

function stripEtag(value: string | null): string | null {
    if (value === null) return null
    return value.replace(/^"|"$/g, '')
}

async function requestError(
    method: string,
    key: string,
    response: S3FetchResponse
): Promise<S3RequestError> {
    let body = ''
    try {
        body = await response.text()
    } catch {
        // HEAD/transport errors can have no body; the status still names the failure.
    }
    const code = xmlTag(body, 'Code')
    const message = xmlTag(body, 'Message')
    const detail =
        message === null
            ? ''
            : message.trim().replace(/\s+/g, ' ').slice(0, 200)
    return new S3RequestError(method, key, response.status, code, detail)
}

function safeErrorText(error: S3RequestError): string {
    return error.message.slice(0, 300)
}

function boundedText(value: string): string {
    return value.length > MAX_XML_RESPONSE_CHARS
        ? value.slice(0, MAX_XML_RESPONSE_CHARS)
        : value
}

function clampMaxObjects(value: number | undefined): number {
    if (value === undefined) return DEFAULT_MAX_LISTED_OBJECTS
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new TypeError(
            'S3 client: listAllObjects maxObjects must be a positive integer'
        )
    }
    return Math.min(value, MAX_LISTED_OBJECTS)
}

function clampMaxKeys(value: number | undefined): number {
    if (value === undefined) return 100
    if (
        !Number.isSafeInteger(value) ||
        value < 1 ||
        value > MAX_LIST_PAGE_KEYS
    ) {
        throw new TypeError(
            `S3 client: maxKeys must be an integer between 1 and ${String(MAX_LIST_PAGE_KEYS)}`
        )
    }
    return value
}

function hasControlCharacter(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index)
        if (code <= 0x1f || code === 0x7f) return true
    }
    return false
}

function normalizeDelimiter(value: string | undefined): string | null {
    if (value === undefined) return null
    const delimiter = value.trim()
    if (delimiter === '') return null
    if (delimiter.length > 16 || hasControlCharacter(delimiter)) {
        throw new TypeError(
            'S3 client: delimiter must be a short control-free string'
        )
    }
    return delimiter
}

function normalizeContinuationToken(
    value: string | null | undefined
): string | null {
    if (value === null || value === undefined) return null
    if (typeof value !== 'string') {
        throw new TypeError('S3 client: continuation token must be a string')
    }
    const token = value.trim()
    if (token === '') return null
    if (token.length > 2048 || hasControlCharacter(token)) {
        throw new TypeError('S3 client: continuation token is invalid')
    }
    return token
}

function normalizeIfMatch(value: string | undefined): string | null {
    if (value === undefined) return null
    const etag = value.trim()
    if (etag === '') return null
    if (etag.length > 256 || hasControlCharacter(etag)) {
        throw new TypeError(
            'S3 client: ifMatch must be a short control-free string'
        )
    }
    return etag
}

function abortResponseBody(response: S3FetchResponse): void {
    try {
        const cancelled = response.body?.cancel?.()
        if (cancelled !== undefined) {
            void Promise.resolve(cancelled).catch(() => {
                /* best-effort abort */
            })
        }
    } catch {
        /* best-effort abort */
    }
}

async function readBoundedBody(
    response: S3FetchResponse,
    key: string,
    maxBytes: number
): Promise<Uint8Array> {
    const reported = sizeHeader(response)
    if (reported !== null && reported > maxBytes) {
        abortResponseBody(response)
        throw new S3ObjectTooLargeError(key, maxBytes, reported)
    }
    const body = response.body
    if (body !== undefined && body !== null) {
        let reader: S3FetchBodyReader | null
        try {
            reader = body.getReader()
        } catch {
            reader = null
        }
        if (reader !== null) {
            const chunks: Uint8Array[] = []
            let total = 0
            try {
                for (;;) {
                    const step = await reader.read()
                    if (step.done) break
                    const chunk = step.value
                    if (chunk === undefined || chunk.byteLength === 0) continue
                    total += chunk.byteLength
                    if (total > maxBytes) {
                        try {
                            await reader.cancel?.()
                        } catch {
                            /* best-effort abort */
                        }
                        throw new S3ObjectTooLargeError(key, maxBytes, total)
                    }
                    chunks.push(chunk)
                }
            } finally {
                try {
                    reader.releaseLock?.()
                } catch {
                    /* release is best effort */
                }
            }
            const bytes = new Uint8Array(total)
            let offset = 0
            for (const chunk of chunks) {
                bytes.set(chunk, offset)
                offset += chunk.byteLength
            }
            return bytes
        }
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxBytes) {
        throw new S3ObjectTooLargeError(key, maxBytes, bytes.byteLength)
    }
    return bytes
}

function assertPresignExpiry(expiresSeconds: number): number {
    if (
        !Number.isSafeInteger(expiresSeconds) ||
        expiresSeconds < S3_MIN_PRESIGN_SECONDS ||
        expiresSeconds > S3_MAX_PRESIGN_SECONDS
    ) {
        throw new TypeError(
            `S3 client: presign expiry must be an integer between ${String(S3_MIN_PRESIGN_SECONDS)} and ${String(S3_MAX_PRESIGN_SECONDS)} seconds`
        )
    }
    return expiresSeconds
}

// ── XML: parse ──────────────────────────────────────────────────────────────

function xmlTag(xml: string, tag: string): string | null {
    const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)
    return match === null ? null : xmlUnescape(match[1] ?? '')
}

function xmlBlocks(xml: string, tag: string, limit: number): string[] {
    const blocks: string[] = []
    const pattern = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g')
    let match: RegExpExecArray | null
    while ((match = pattern.exec(xml)) !== null) {
        blocks.push(match[1] ?? '')
        if (blocks.length >= limit) break
    }
    return blocks
}

function xmlObjects(xml: string, limit = MAX_LIST_PAGE_KEYS): S3ListedObject[] {
    const objects: S3ListedObject[] = []
    for (const body of xmlBlocks(xml, 'Contents', limit)) {
        const key = xmlTag(body, 'Key')
        if (key === null || key === '') continue
        const rawSize = xmlTag(body, 'Size')
        const size =
            rawSize !== null && /^\d+$/.test(rawSize) ? Number(rawSize) : 0
        objects.push({
            key,
            sizeBytes: Number.isSafeInteger(size) ? size : 0,
            etag: stripEtag(xmlTag(body, 'ETag')),
        })
    }
    return objects
}

function xmlCommonPrefixes(xml: string, limit: number): string[] {
    const prefixes: string[] = []
    const seen = new Set<string>()
    for (const body of xmlBlocks(xml, 'CommonPrefixes', limit)) {
        const prefix = xmlTag(body, 'Prefix')
        if (prefix === null || prefix === '' || seen.has(prefix)) continue
        seen.add(prefix)
        prefixes.push(prefix)
    }
    return prefixes
}

function parseBucketsXml(xml: string): S3BucketSummary[] {
    const buckets: S3BucketSummary[] = []
    for (const body of xmlBlocks(xml, 'Bucket', MAX_LISTED_OBJECTS)) {
        const name = xmlTag(body, 'Name')
        if (name === null || name === '') continue
        buckets.push({
            name,
            creationDate: xmlTag(body, 'CreationDate'),
        })
    }
    return buckets
}

function parseCorsXml(xml: string): S3CorsRule[] {
    const rules: S3CorsRule[] = []
    for (const body of xmlBlocks(xml, 'CORSRule', MAX_CORS_RULES)) {
        const allowedOrigins = xmlTags(body, 'AllowedOrigin')
        const allowedMethods = xmlTags(body, 'AllowedMethod').filter(
            (method): method is S3CorsMethod => isCorsMethod(method)
        )
        if (allowedOrigins.length === 0 || allowedMethods.length === 0) continue
        const maxAge = xmlTag(body, 'MaxAgeSeconds')
        rules.push({
            id: xmlTag(body, 'ID') ?? undefined,
            allowedOrigins,
            allowedMethods,
            allowedHeaders: xmlTags(body, 'AllowedHeader'),
            exposeHeaders: xmlTags(body, 'ExposeHeader'),
            maxAgeSeconds:
                maxAge !== null && /^\d+$/.test(maxAge)
                    ? Number(maxAge)
                    : undefined,
        })
    }
    return rules
}

function parseLifecycleXml(xml: string): S3LifecycleRule[] {
    const rules: S3LifecycleRule[] = []
    for (const body of xmlBlocks(xml, 'Rule', MAX_LIFECYCLE_RULES)) {
        const expiration = xmlTag(body, 'Expiration')
        const days = expiration === null ? null : xmlTag(expiration, 'Days')
        if (days === null || !/^\d+$/.test(days)) continue
        const filter = xmlTag(body, 'Filter')
        const prefix =
            filter !== null ? xmlTag(filter, 'Prefix') : xmlTag(body, 'Prefix')
        rules.push({
            id: xmlTag(body, 'ID') ?? undefined,
            prefix: prefix ?? undefined,
            enabled: (xmlTag(body, 'Status') ?? 'Enabled') === 'Enabled',
            expirationDays: Number(days),
        })
    }
    return rules
}

function xmlTags(xml: string, tag: string): string[] {
    return xmlBlocks(xml, tag, 1_000)
}

function xmlUnescape(value: string): string {
    return value
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&')
}

// ── XML: build ──────────────────────────────────────────────────────────────

const S3_XML_NAMESPACE = 'http://s3.amazonaws.com/doc/2006-03-01/'

function xmlEscape(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')
}

function buildCorsXml(rules: readonly S3CorsRule[]): string {
    if (rules.length === 0) {
        throw new TypeError(
            'S3 client: a CORS configuration needs at least one rule'
        )
    }
    const parts = [`<CORSConfiguration xmlns="${S3_XML_NAMESPACE}">`]
    for (const rule of rules.slice(0, MAX_CORS_RULES)) {
        parts.push('<CORSRule>')
        if (rule.id !== undefined && rule.id !== '') {
            parts.push(`<ID>${xmlEscape(rule.id)}</ID>`)
        }
        for (const origin of rule.allowedOrigins) {
            parts.push(`<AllowedOrigin>${xmlEscape(origin)}</AllowedOrigin>`)
        }
        for (const method of rule.allowedMethods) {
            parts.push(`<AllowedMethod>${xmlEscape(method)}</AllowedMethod>`)
        }
        for (const allowedHeader of rule.allowedHeaders ?? []) {
            parts.push(
                `<AllowedHeader>${xmlEscape(allowedHeader)}</AllowedHeader>`
            )
        }
        for (const exposeHeader of rule.exposeHeaders ?? []) {
            parts.push(
                `<ExposeHeader>${xmlEscape(exposeHeader)}</ExposeHeader>`
            )
        }
        if (rule.maxAgeSeconds !== undefined) {
            parts.push(
                `<MaxAgeSeconds>${String(rule.maxAgeSeconds)}</MaxAgeSeconds>`
            )
        }
        parts.push('</CORSRule>')
    }
    parts.push('</CORSConfiguration>')
    return parts.join('')
}

function buildLifecycleXml(rules: readonly S3LifecycleRule[]): string {
    if (rules.length === 0) {
        throw new TypeError(
            'S3 client: a lifecycle configuration needs at least one rule'
        )
    }
    const parts = [`<LifecycleConfiguration xmlns="${S3_XML_NAMESPACE}">`]
    for (const rule of rules.slice(0, MAX_LIFECYCLE_RULES)) {
        parts.push('<Rule>')
        if (rule.id !== undefined && rule.id !== '') {
            parts.push(`<ID>${xmlEscape(rule.id)}</ID>`)
        }
        parts.push(
            `<Status>${rule.enabled === false ? 'Disabled' : 'Enabled'}</Status>`
        )
        parts.push(
            `<Filter><Prefix>${xmlEscape(rule.prefix ?? '')}</Prefix></Filter>`
        )
        parts.push(
            `<Expiration><Days>${String(rule.expirationDays)}</Days></Expiration>`
        )
        parts.push('</Rule>')
    }
    parts.push('</LifecycleConfiguration>')
    return parts.join('')
}

// ── presign signing ─────────────────────────────────────────────────────────

const encoder = new TextEncoder()

async function deriveSigningKey(
    secretAccessKey: string,
    dateStamp: string,
    region: string,
    service: string
): Promise<Uint8Array> {
    const dateKey = await hmacSha256(
        encoder.encode(`AWS4${secretAccessKey}`),
        dateStamp
    )
    const regionKey = await hmacSha256(dateKey, region)
    const serviceKey = await hmacSha256(regionKey, service)
    return hmacSha256(serviceKey, 'aws4_request')
}

async function hmacSha256(key: Uint8Array, value: string): Promise<Uint8Array> {
    const cryptoKey = await globalThis.crypto.subtle.importKey(
        'raw',
        new Uint8Array(key),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    )
    const signature = await globalThis.crypto.subtle.sign(
        'HMAC',
        cryptoKey,
        encoder.encode(value)
    )
    return new Uint8Array(signature)
}

function hex(bytes: Uint8Array): string {
    let text = ''
    for (const byte of bytes) text += byte.toString(16).padStart(2, '0')
    return text
}

function isCorsMethod(value: string): value is S3CorsMethod {
    return (
        value === 'GET' ||
        value === 'PUT' ||
        value === 'POST' ||
        value === 'DELETE' ||
        value === 'HEAD'
    )
}

async function defaultFetch(
    url: string,
    init: S3FetchInit
): Promise<S3FetchResponse> {
    return globalThis.fetch(url, {
        method: init.method,
        headers: init.headers,
        // RequestInit.body requires an ArrayBuffer-backed view under TS 5.7.
        ...(init.body === undefined ? {} : { body: new Uint8Array(init.body) }),
    })
}
