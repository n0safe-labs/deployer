/**
 * AWS Signature Version 4, shared by the Secrets Manager provider and the S3-compatible backup client.
 *
 * This is the same WebCrypto implementation the capabilities package already used: no AWS SDK, no
 * Node `crypto` dependency, and deterministic output for a given date, URL, headers and payload so
 * tests can pin the signature. The signer itself is operation-agnostic — the caller supplies the
 * method and the payload hash (or the payload, which is hashed here).
 */

export type AwsCredentials = {
    readonly accessKeyId: string
    readonly secretAccessKey: string
    readonly sessionToken?: string
}

export type AwsV4SignOptions = {
    readonly url: string
    /** HTTP method, uppercase. Defaults to `POST` for the historical Secrets Manager call. */
    readonly method?: string
    readonly headers: Readonly<Record<string, string>>
    /** A string or byte payload; hashed here unless `payloadHash` is supplied. */
    readonly body?: string | Uint8Array
    /**
     * Precomputed lowercase hex SHA-256 of the payload. S3 requires
     * `x-amz-content-sha256`; passing the same value here keeps the signature and the header in
     * agreement. An empty GET/HEAD/DELETE uses `EMPTY_PAYLOAD_SHA256`.
     */
    readonly payloadHash?: string
    readonly region: string
    readonly service: string
    readonly credentials: AwsCredentials
    readonly date: Date
}

const ALGORITHM = 'AWS4-HMAC-SHA256'
const encoder = new TextEncoder()

/** WebCrypto's DOM types require an ArrayBuffer-backed view under TS 5.7. */
const buffer = (value: Uint8Array): ArrayBuffer =>
    value.buffer.slice(
        value.byteOffset,
        value.byteOffset + value.byteLength
    ) as ArrayBuffer

/** SHA-256 of an empty body, the payload hash for GET/HEAD/DELETE. */
export const EMPTY_PAYLOAD_SHA256 =
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

/**
 * Sign one request with SigV4 and return the headers to send. The `host` and `x-amz-date` headers
 * are part of the signature even though `host` is left for the HTTP client to add. The signature is
 * deterministic for a given date, URL, headers and body.
 */
export async function signAwsV4Request(
    options: AwsV4SignOptions
): Promise<Record<string, string>> {
    const url = new URL(options.url)
    const method = (options.method ?? 'POST').toUpperCase()
    const amzDate = amzDateOf(options.date)
    const dateStamp = amzDate.slice(0, 8)

    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(options.headers)) {
        headers[name.toLowerCase()] = normalizeHeader(value)
    }
    headers.host = url.host
    headers['x-amz-date'] = amzDate
    const sessionToken = options.credentials.sessionToken?.trim()
    if (sessionToken !== undefined && sessionToken.length > 0) {
        headers['x-amz-security-token'] = sessionToken
    }

    const names = Object.keys(headers).sort()
    const canonicalHeaders =
        names.map((name) => `${name}:${headers[name] ?? ''}`).join('\n') + '\n'
    const signedHeaders = names.join(';')
    const payloadHash =
        options.payloadHash ?? (await sha256Hex(options.body ?? ''))
    const canonicalRequest = [
        method,
        canonicalUri(url),
        canonicalQuery(url),
        canonicalHeaders,
        signedHeaders,
        payloadHash,
    ].join('\n')

    const scope = `${dateStamp}/${options.region}/${options.service}/aws4_request`
    const stringToSign = [
        ALGORITHM,
        amzDate,
        scope,
        await sha256Hex(canonicalRequest),
    ].join('\n')

    const signingKey = await signingKeyFor(
        options.credentials.secretAccessKey,
        dateStamp,
        options.region,
        options.service
    )
    const signature = hex(await hmacSha256(signingKey, stringToSign))

    const sent: Record<string, string> = {}
    for (const name of names) {
        if (name !== 'host') sent[name] = headers[name] ?? ''
    }
    sent.authorization =
        `${ALGORITHM} Credential=${options.credentials.accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`
    return sent
}

export function amzDateOf(date: Date): string {
    return date
        .toISOString()
        .replace(/[:-]/g, '')
        .replace(/\.\d{3}Z$/, 'Z')
}

export function canonicalUri(url: URL): string {
    return url.pathname.length === 0 ? '/' : url.pathname
}

export function canonicalQuery(url: URL): string {
    const pairs: Array<readonly [string, string]> = []
    url.searchParams.forEach((value, key) => {
        pairs.push([key, value])
    })
    pairs.sort(([leftKey, leftValue], [rightKey, rightValue]) => {
        if (leftKey !== rightKey) return leftKey < rightKey ? -1 : 1
        if (leftValue === rightValue) return 0
        return leftValue < rightValue ? -1 : 1
    })
    return pairs
        .map(([key, value]) => `${awsUrlEncode(key)}=${awsUrlEncode(value)}`)
        .join('&')
}

export function awsUrlEncode(value: string): string {
    return encodeURIComponent(value).replace(
        /[!'()*]/g,
        (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    )
}

function normalizeHeader(value: string): string {
    return value.trim().replace(/\s+/g, ' ')
}

async function signingKeyFor(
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

export async function sha256Hex(value: string | Uint8Array): Promise<string> {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value
    const digest = await globalThis.crypto.subtle.digest(
        'SHA-256',
        buffer(bytes)
    )
    return hex(new Uint8Array(digest))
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
