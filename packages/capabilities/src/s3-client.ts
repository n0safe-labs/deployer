/**
 * A minimal S3-compatible client: PUT, GET, HEAD, DELETE and ListObjectsV2 over SigV4.
 *
 * There is no AWS SDK dependency. The signing key is the same WebCrypto implementation the
 * Secrets Manager provider uses (`aws-sigv4.ts`), generalised to any method and payload. Bodies are
 * bounded byte arrays — the backup services already cap an archive at 64 MiB — so the client does
 * not add a streaming abstraction that would be unused.
 *
 * The client never logs or returns credentials. Errors name the operation, the key and the HTTP
 * status plus a bounded S3 error code/message; the Authorization header and secret key stay out of
 * every message.
 */

import {
    EMPTY_PAYLOAD_SHA256,
    awsUrlEncode,
    sha256Hex,
    signAwsV4Request,
    type AwsCredentials,
} from './aws-sigv4'

export type S3Credentials = AwsCredentials

export type S3FetchResponse = {
    readonly ok: boolean
    readonly status: number
    readonly headers?: { get(name: string): string | null }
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

export type S3ClientConfig = {
    /** Origin and optional base path, e.g. `https://s3.example.com` or `http://minio:9000`. */
    readonly endpoint: string
    readonly region: string
    readonly bucket: string
    readonly credentials: AwsCredentials
    /** Optional key prefix without a leading slash. */
    readonly prefix?: string
    /** `true` addresses `<endpoint>/<bucket>/<key>`; `false` uses `<bucket>.<endpoint>/<key>`. */
    readonly forcePathStyle?: boolean
    readonly fetch?: S3Fetch
    readonly now?: () => Date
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

export type S3BucketHealth =
    | { readonly healthy: true }
    | { readonly healthy: false; readonly reason: string }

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

export type S3Client = ReturnType<typeof createS3Client>

export function createS3Client(config: S3ClientConfig) {
    const endpoint = parseEndpoint(config.endpoint)
    const bucket = assertBucket(config.bucket)
    const region = config.region.trim()
    if (!/^[a-z0-9-]+$/.test(region)) {
        throw new TypeError(
            'S3 client: region must contain only lowercase letters, digits and dashes'
        )
    }
    const prefix = normalizePrefix(config.prefix ?? '')
    const forcePathStyle = config.forcePathStyle ?? false
    const http = config.fetch ?? defaultFetch
    const now = config.now ?? (() => new Date())
    const bucketUrl = buildBucketUrl(endpoint, bucket, forcePathStyle)

    const objectKey = (key: string): string => {
        const clean = key.replace(/^\/+/, '')
        return prefix === '' ? clean : `${prefix}/${clean}`
    }

    const objectUrl = (key: string): URL => {
        const url = new URL(bucketUrl)
        url.pathname = joinPath(url.pathname, encodeKey(key))
        return url
    }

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

    const request = async (input: {
        readonly method: string
        readonly url: URL
        readonly headers: Record<string, string>
        readonly body?: Uint8Array
        readonly payloadHash: string
        readonly key: string
    }): Promise<S3FetchResponse> => {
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

    const getObject = async (key: string): Promise<S3Object | null> => {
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
        const body = new Uint8Array(await response.arrayBuffer())
        return {
            key: fullKey,
            body,
            sizeBytes: body.byteLength,
            etag: stripEtag(header(response, 'etag')),
            sha256: header(response, 'x-amz-meta-sha256'),
            contentType: header(response, 'content-type'),
        }
    }

    const deleteObject = async (key: string): Promise<boolean> => {
        const fullKey = objectKey(key)
        const url = objectUrl(fullKey)
        const response = await request({
            method: 'DELETE',
            url,
            headers: {},
            payloadHash: EMPTY_PAYLOAD_SHA256,
            key: fullKey,
        })
        if (response.status === 404) return false
        if (!response.ok) throw await requestError('DELETE', fullKey, response)
        return true
    }

    const listObjects = async (
        listPrefix: string
    ): Promise<S3ListedObject[]> => {
        const objects: S3ListedObject[] = []
        const basePrefix = normalizePrefix(listPrefix)
        const fullPrefix =
            prefix === ''
                ? basePrefix
                : basePrefix === ''
                  ? `${prefix}/`
                  : `${prefix}/${basePrefix}`
        let continuationToken: string | null = null
        do {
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
                throw await requestError(
                    'GET',
                    `${bucket}/?list-type=2`,
                    response
                )
            }
            const xml = await response.text()
            for (const item of xmlObjects(xml)) objects.push(item)
            continuationToken = xmlTag(xml, 'NextContinuationToken')
        } while (continuationToken !== null && continuationToken !== '')
        return objects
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

    return {
        bucket,
        prefix,
        publicLocation: `s3://${bucket}${prefix === '' ? '' : `/${prefix}`}`,
        objectKey,
        putObject,
        getObject,
        headObject,
        deleteObject,
        listObjects,
        checkHealth,
    }
}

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
    return prefix
        .trim()
        .replace(/^\/+/, '')
        .replace(/\/+$/, '')
        .split('/')
        .filter(
            (segment) => segment !== '' && segment !== '.' && segment !== '..'
        )
        .join('/')
}

function buildBucketUrl(
    endpoint: URL,
    bucket: string,
    forcePathStyle: boolean
): string {
    if (forcePathStyle) {
        const url = new URL(endpoint)
        url.pathname = joinPath(url.pathname, bucket)
        return url.toString()
    }
    const url = new URL(endpoint)
    url.hostname = `${bucket}.${url.hostname}`
    return url.toString()
}

function joinPath(base: string, suffix: string): string {
    const left = base.replace(/\/+$/, '')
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

function xmlTag(xml: string, tag: string): string | null {
    const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)
    return match === null ? null : xmlUnescape(match[1] ?? '')
}

function xmlObjects(xml: string): S3ListedObject[] {
    const objects: S3ListedObject[] = []
    const pattern = /<Contents>([\s\S]*?)<\/Contents>/g
    let match: RegExpExecArray | null
    while ((match = pattern.exec(xml)) !== null) {
        const body = match[1] ?? ''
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

function xmlUnescape(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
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
