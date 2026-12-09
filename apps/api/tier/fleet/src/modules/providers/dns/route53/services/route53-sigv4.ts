import { createHash, createHmac } from 'node:crypto'

/**
 * AWS Signature Version 4 for Route 53.
 *
 * Route 53 is a global service signed in `us-east-1` with service name `route53`. The
 * implementation is dependency-free (the repo has no AWS SDK) and pure apart from the
 * supplied clock, so a spec can pin the date and assert the exact Authorization header.
 */

const ALGORITHM = 'AWS4-HMAC-SHA256'
const SERVICE = 'route53'
const REGION = 'us-east-1'

export type AwsCredentials = {
    readonly accessKeyId: string
    readonly secretAccessKey: string
    readonly sessionToken?: string | null
}

const sha256 = (value: string): string =>
    createHash('sha256').update(value, 'utf8').digest('hex')

const hmac = (key: Buffer | string, value: string): Buffer =>
    createHmac('sha256', key).update(value, 'utf8').digest()

/** RFC 3986 encoding for a path segment or a query component. */
const encodeRfc3986 = (value: string): string =>
    encodeURIComponent(value).replace(
        /[!'()*]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    )

export function canonicalQuery(url: URL): string {
    const entries = [...url.searchParams.entries()]
        .map(
            ([key, value]) =>
                [encodeRfc3986(key), encodeRfc3986(value)] as const
        )
        .sort(([leftKey, leftValue], [rightKey, rightValue]) =>
            leftKey === rightKey
                ? leftValue.localeCompare(rightValue)
                : leftKey.localeCompare(rightKey)
        )
    return entries.map(([key, value]) => `${key}=${value}`).join('&')
}

export function canonicalPath(url: URL): string {
    const path = url.pathname === '' ? '/' : url.pathname
    return path
        .split('/')
        .map((segment) => encodeRfc3986(decodeURIComponent(segment)))
        .join('/')
}

export type SignedRequestHeaders = Record<string, string>

export function signAwsRequest(input: {
    readonly method: string
    readonly url: URL
    readonly body: string
    readonly credentials: AwsCredentials
    readonly now?: Date
    readonly region?: string
    readonly service?: string
}): SignedRequestHeaders {
    const now = input.now ?? new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = amzDate.slice(0, 8)
    const region = input.region ?? REGION
    const service = input.service ?? SERVICE
    const payloadHash = sha256(input.body)

    const headers: Record<string, string> = {
        host: input.url.host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        ...(input.credentials.sessionToken
            ? { 'x-amz-security-token': input.credentials.sessionToken }
            : {}),
    }
    const sortedNames = Object.keys(headers).sort()
    const canonicalHeaders = sortedNames
        .map((name) => `${name}:${(headers[name] ?? '').trim()}\n`)
        .join('')
    const signedHeaders = sortedNames.join(';')

    const canonicalRequest = [
        input.method.toUpperCase(),
        canonicalPath(input.url),
        canonicalQuery(input.url),
        canonicalHeaders,
        signedHeaders,
        payloadHash,
    ].join('\n')

    const scope = `${dateStamp}/${region}/${service}/aws4_request`
    const stringToSign = [
        ALGORITHM,
        amzDate,
        scope,
        sha256(canonicalRequest),
    ].join('\n')

    const dateKey = hmac(`AWS4${input.credentials.secretAccessKey}`, dateStamp)
    const regionKey = hmac(dateKey, region)
    const serviceKey = hmac(regionKey, service)
    const signingKey = hmac(serviceKey, 'aws4_request')
    const signature = createHmac('sha256', signingKey)
        .update(stringToSign, 'utf8')
        .digest('hex')

    return {
        Authorization: `${ALGORITHM} Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
        'X-Amz-Date': amzDate,
        'X-Amz-Content-Sha256': payloadHash,
        ...(input.credentials.sessionToken
            ? { 'X-Amz-Security-Token': input.credentials.sessionToken }
            : {}),
    }
}
