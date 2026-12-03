/**
 * `secret://aws/<secretId>[#<field>]` → an AWS Secrets Manager secret.
 *
 * The shared grammar's `#` label is a FIELD here (not a version, which is provider-defined; see
 * `secret-ref.ts`). Without a label the raw `SecretString` is returned, so a plain token secret
 * needs no JSON wrapper:
 *
 *     secret://aws/prod/api-token            → the whole SecretString
 *     secret://aws/prod/app#databasePassword → a top-level JSON field
 *
 * The call is `GetSecretValue` against the regional endpoint:
 *
 *     POST https://secretsmanager.<AWS_REGION>.amazonaws.com/
 *     X-Amz-Target: secretsmanager.GetSecretValue
 *     {"SecretId":"<secretId>"}
 *
 * SigV4 is implemented with WebCrypto (`globalThis.crypto.subtle`), so no AWS SDK is added. The
 * credentials come from `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`, with an optional
 * `AWS_SESSION_TOKEN`, and the region from `AWS_REGION`. A `ResourceNotFoundException` resolves to
 * `null`; every other error, a missing `SecretString`, invalid JSON and a missing field reject with
 * a message naming the provider, secret and field — never the secret value or credentials.
 *
 * AWS secret ids are addressed by name here (the key grammar has no `:`), so an ARN is not a
 * legal reference today; use the secret's name and the region that owns it.
 */

import type { SecretProvider } from './secret-ref'

export const AWS_REGION_ENV = 'AWS_REGION'
export const AWS_ACCESS_KEY_ID_ENV = 'AWS_ACCESS_KEY_ID'
export const AWS_SECRET_ACCESS_KEY_ENV = 'AWS_SECRET_ACCESS_KEY'
export const AWS_SESSION_TOKEN_ENV = 'AWS_SESSION_TOKEN'

const SERVICE = 'secretsmanager'
const ALGORITHM = 'AWS4-HMAC-SHA256'
const CONTENT_TYPE = 'application/x-amz-json-1.1'
const TARGET = 'secretsmanager.GetSecretValue'
const REGION_NAME = /^[a-z0-9-]+$/

export type AwsCredentials = {
    readonly accessKeyId: string
    readonly secretAccessKey: string
    readonly sessionToken?: string
}

export type AwsSecretConfig = {
    readonly region: string
    readonly credentials: AwsCredentials
}

/** The only parts of `Response` this provider reads; keeps the package free of a DOM lib. */
export type AwsFetchResponse = {
    readonly ok: boolean
    readonly status: number
    text(): Promise<string>
}

export type AwsFetch = (
    url: string,
    init: {
        readonly method: 'POST'
        readonly headers: Record<string, string>
        readonly body: string
    }
) => Promise<AwsFetchResponse>

export type AwsSecretProviderOptions = {
    /** The provider id a reference uses; `secret://aws/...` by default. */
    readonly id?: string
    /** The region that owns the secret. Required. */
    readonly region: string
    /** Static credentials. Required; the runtime passes the `AWS_*` environment values. */
    readonly credentials: AwsCredentials
    /** The HTTP client; defaults to the global `fetch`. Injected in tests. */
    readonly fetch?: AwsFetch
    /** API origin; overridable for tests, never for production routing. */
    readonly endpoint?: string
    /** Clock used for the SigV4 date; defaults to `new Date()`. Injected in tests. */
    readonly now?: () => Date
}

/**
 * Read `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and the optional
 * `AWS_SESSION_TOKEN`. Returns `null` unless the region and both required credentials are present,
 * which is how the runtime decides whether to register the provider at all.
 */
export function awsSecretConfigFromEnv(
    source: Record<string, string | undefined> = process.env
): AwsSecretConfig | null {
    const region = textOrNull(source[AWS_REGION_ENV])
    const credentials = awsCredentialsFromEnv(source)
    if (region === null || credentials === null) return null
    return { region, credentials }
}

/** The credential half of `awsSecretConfigFromEnv`; `null` when either required key is absent. */
export function awsCredentialsFromEnv(
    source: Record<string, string | undefined> = process.env
): AwsCredentials | null {
    const accessKeyId = textOrNull(source[AWS_ACCESS_KEY_ID_ENV])
    const secretAccessKey = textOrNull(source[AWS_SECRET_ACCESS_KEY_ENV])
    if (accessKeyId === null || secretAccessKey === null) return null
    const sessionToken = textOrNull(source[AWS_SESSION_TOKEN_ENV])
    return {
        accessKeyId,
        secretAccessKey,
        ...(sessionToken === null ? {} : { sessionToken }),
    }
}

export function awsSecretProvider(
    options: AwsSecretProviderOptions
): SecretProvider {
    const id = options.id ?? 'aws'
    const region = options.region.trim()
    if (!REGION_NAME.test(region)) {
        throw new TypeError(
            `awsSecretProvider: region is required (${AWS_REGION_ENV})`
        )
    }
    const accessKeyId = options.credentials.accessKeyId.trim()
    if (accessKeyId.length === 0) {
        throw new TypeError(
            `awsSecretProvider: access key is required (${AWS_ACCESS_KEY_ID_ENV})`
        )
    }
    const secretAccessKey = options.credentials.secretAccessKey.trim()
    if (secretAccessKey.length === 0) {
        throw new TypeError(
            `awsSecretProvider: secret access key is required (${AWS_SECRET_ACCESS_KEY_ENV})`
        )
    }
    const sessionToken = options.credentials.sessionToken?.trim()
    const credentials: AwsCredentials = {
        accessKeyId,
        secretAccessKey,
        ...(sessionToken === undefined || sessionToken.length === 0
            ? {}
            : { sessionToken }),
    }

    const endpoint = (
        options.endpoint ?? `https://${SERVICE}.${region}.amazonaws.com`
    ).replace(/\/+$/, '')
    if (!/^https?:\/\//i.test(endpoint)) {
        throw new TypeError(
            'awsSecretProvider: endpoint must be an http(s) URL'
        )
    }
    const url = `${endpoint}/`
    const http = options.fetch ?? defaultFetch
    const now = options.now ?? (() => new Date())

    const getSecret = async (
        secretId: string
    ): Promise<Record<string, unknown> | null> => {
        const body = JSON.stringify({ SecretId: secretId })
        const headers = await signAwsV4Request({
            url,
            headers: {
                'content-type': CONTENT_TYPE,
                'x-amz-target': TARGET,
            },
            body,
            region,
            service: SERVICE,
            credentials,
            date: now(),
        })

        let response: AwsFetchResponse
        try {
            response = await http(url, { method: 'POST', headers, body })
        } catch (error) {
            throw Object.assign(
                new Error(
                    `${id}: could not reach AWS Secrets Manager in '${region}' ` +
                        `(${errorText(error)})`
                ),
                { cause: error }
            )
        }

        const parsed = await readJson(response)
        if (!response.ok) {
            if (awsErrorType(parsed) === 'ResourceNotFoundException') {
                return null
            }
            throw awsError(id, secretId, response, parsed)
        }
        if (parsed === null) {
            throw new Error(
                `${id}: secret '${secretId}' returned a non-JSON response`
            )
        }
        return parsed
    }

    return {
        id,
        exists: async (ref) => (await getSecret(ref.key)) !== null,
        resolve: async (ref) => {
            const body = await getSecret(ref.key)
            if (body === null) return null
            const secretString = readSecretString(id, ref.key, body)
            return readField(id, ref.key, ref.version, secretString)
        },
    }
}

function textOrNull(value: string | undefined): string | null {
    const text = value?.trim()
    return text === undefined || text.length === 0 ? null : text
}

async function defaultFetch(
    url: string,
    init: {
        readonly method: 'POST'
        readonly headers: Record<string, string>
        readonly body: string
    }
): Promise<AwsFetchResponse> {
    return globalThis.fetch(url, init)
}

function readSecretString(
    id: string,
    secretId: string,
    body: Record<string, unknown>
): string {
    const value = body.SecretString
    if (typeof value === 'string') return value
    if (body.SecretBinary !== undefined) {
        throw new Error(
            `${id}: secret '${secretId}' is binary; only SecretString is supported`
        )
    }
    throw new Error(`${id}: secret '${secretId}' has no SecretString`)
}

/** No label → the raw string; a label → a top-level JSON field of that name. */
function readField(
    id: string,
    secretId: string,
    field: string | null,
    secretString: string
): string {
    if (field === null) return secretString

    let parsed: unknown
    try {
        parsed = JSON.parse(secretString) as unknown
    } catch {
        throw new Error(
            `${id}: secret '${secretId}' is not valid JSON; cannot select ` +
                `field '${field}'`
        )
    }
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
    ) {
        throw new Error(
            `${id}: secret '${secretId}' is not a JSON object; cannot select ` +
                `field '${field}'`
        )
    }

    const record = parsed as Record<string, unknown>
    if (!Object.prototype.hasOwnProperty.call(record, field)) {
        throw new Error(`${id}: secret '${secretId}' has no field '${field}'`)
    }

    const value = record[field]
    if (typeof value === 'string') return value
    if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value)
    }
    if (typeof value === 'boolean') return String(value)
    throw new Error(
        `${id}: secret '${secretId}' field '${field}' is not a string`
    )
}

async function readJson(
    response: AwsFetchResponse
): Promise<Record<string, unknown> | null> {
    try {
        const body = JSON.parse(await response.text()) as unknown
        return typeof body === 'object' && body !== null
            ? (body as Record<string, unknown>)
            : null
    } catch {
        return null
    }
}

function awsErrorType(body: Record<string, unknown> | null): string | null {
    const raw = body?.__type ?? body?.code
    if (typeof raw !== 'string' || raw.length === 0) return null
    const hash = raw.lastIndexOf('#')
    return hash === -1 ? raw : raw.slice(hash + 1)
}

function awsError(
    id: string,
    secretId: string,
    response: AwsFetchResponse,
    body: Record<string, unknown> | null
): Error {
    const type = awsErrorType(body)
    const rawMessage = body?.message ?? body?.Message
    const detail =
        typeof rawMessage === 'string' ? rawMessage.trim().slice(0, 200) : ''
    return new Error(
        `${id}: secret '${secretId}' could not be read ` +
            `(HTTP ${response.status}${type === null ? '' : ` ${type}`})` +
            `${detail.length === 0 ? '' : `: ${detail}`}`
    )
}

// ── SigV4 ───────────────────────────────────────────────────────────────────────────────────────

export type AwsV4SignOptions = {
    readonly url: string
    readonly headers: Readonly<Record<string, string>>
    readonly body: string
    readonly region: string
    readonly service: string
    readonly credentials: AwsCredentials
    readonly date: Date
}

/**
 * Sign one POST with SigV4 and return the headers to send. The `host` and `x-amz-date` headers are
 * part of the signature even though `host` is left for the HTTP client to add. The signature is
 * deterministic for a given date, URL, headers and body, which is what the spec pins.
 */
export async function signAwsV4Request(
    options: AwsV4SignOptions
): Promise<Record<string, string>> {
    const url = new URL(options.url)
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
    const canonicalRequest = [
        'POST',
        canonicalUri(url),
        canonicalQuery(url),
        canonicalHeaders,
        signedHeaders,
        await sha256Hex(options.body),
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

const encoder = new TextEncoder()

function amzDateOf(date: Date): string {
    return date
        .toISOString()
        .replace(/[:-]/g, '')
        .replace(/\.\d{3}Z$/, 'Z')
}

function canonicalUri(url: URL): string {
    return url.pathname.length === 0 ? '/' : url.pathname
}

function canonicalQuery(url: URL): string {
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

function awsUrlEncode(value: string): string {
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

async function sha256Hex(value: string): Promise<string> {
    const digest = await globalThis.crypto.subtle.digest(
        'SHA-256',
        encoder.encode(value)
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

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
