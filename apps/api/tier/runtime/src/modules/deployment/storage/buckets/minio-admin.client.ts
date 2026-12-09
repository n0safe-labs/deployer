/**
 * Per-bucket credentials from MinIO.
 *
 * ── WHY STS, NOT THE ENCRYPTED ADMIN API ────────────────────────────────────
 * MinIO's service-account admin calls encrypt their JSON body with the root
 * secret in MinIO's DARE format. Re-implementing that format in the runtime is
 * a large crypto surface for no benefit here. MinIO implements the standard STS
 * `AssumeRole` action, which mints a temporary access key with an inline session
 * policy — exactly "a credential limited to this bucket's ARN" — and it is
 * ordinary SigV4, which this repository already implements.
 *
 * ── EXTERNAL S3 IS OPERATOR-MANAGED ─────────────────────────────────────────
 * An external S3 bucket's IAM key is created in the operator's account; this
 * client refuses to fabricate one. The service then requires the keys on the
 * create request. A MinIO temporary credential carries a session token, which
 * the service seals beside its secret.
 */

import {
    sha256Hex,
    signAwsV4Request,
    type AwsCredentials,
} from '@deployer/capabilities'
import type { S3Fetch, S3FetchResponse } from '@deployer/capabilities'

import { MinioAdminRequestError } from './minio-admin.error'

export type MinioAdminConfig = {
    readonly backend: 'minio' | 'external-s3' | null
    /** Null when the environment did not configure object storage. */
    readonly endpoint: string | null
    readonly region: string
    readonly credentials: AwsCredentials | null
    readonly fetch?: S3Fetch
    readonly now?: () => Date
}

export type IssuedBucketCredential = {
    readonly accessKeyId: string
    readonly secretAccessKey: string
    readonly sessionToken: string | null
    readonly expiresAt: string | null
}

export type BucketCredentialIssuance =
    | {
          readonly ok: true
          readonly credentials: IssuedBucketCredential
          readonly policy: string
      }
    | {
          readonly ok: false
          readonly unsupported: true
          readonly reason: string
      }

export type BucketCredentialRevocation = {
    readonly ok: boolean
    readonly unsupported: boolean
    readonly reason: string
}

export type BucketCredentialIssuer = {
    readonly issueBucketCredentials: (input: {
        readonly bucketName: string
        readonly prefix?: string | null
        readonly expiresSeconds?: number
    }) => Promise<BucketCredentialIssuance>
    readonly revokeBucketCredentials: (input: {
        readonly accessKeyId: string
    }) => Promise<BucketCredentialRevocation>
}

const MIN_STS_SECONDS = 900
const MAX_STS_SECONDS = 604_800
const DEFAULT_STS_SECONDS = 604_800
const MAX_XML_CHARS = 256 * 1024

export function createMinioAdminClient(
    config: MinioAdminConfig
): BucketCredentialIssuer {
    const http: S3Fetch = config.fetch ?? defaultFetch
    const now = config.now ?? (() => new Date())

    const unavailableReason = (): string | null => {
        if (config.backend === 'external-s3')
            return 'External S3 credentials are operator-managed IAM keys; the platform does not mint them'
        if (config.backend === null) return 'Object storage is not configured'
        if (config.endpoint === null)
            return 'OBJECT_STORAGE_ENDPOINT is not configured'
        if (config.credentials === null)
            return 'OBJECT_STORAGE_ACCESS_KEY_ID / OBJECT_STORAGE_SECRET_ACCESS_KEY are not configured'
        return null
    }

    const issueBucketCredentials: BucketCredentialIssuer['issueBucketCredentials'] =
        async (input) => {
            const reason = unavailableReason()
            if (reason !== null) {
                return { ok: false, unsupported: true, reason }
            }
            const endpoint = config.endpoint
            const credentials = config.credentials
            if (endpoint === null || credentials === null) {
                return {
                    ok: false,
                    unsupported: true,
                    reason: 'Object storage is not configured',
                }
            }
            const bucketName = assertBucket(input.bucketName)
            const expiresSeconds = clampStsSeconds(input.expiresSeconds)
            const policy = buildBucketSessionPolicy(
                bucketName,
                input.prefix ?? null
            )

            const url = new URL(endpoint)
            url.searchParams.set('Action', 'AssumeRole')
            url.searchParams.set('Version', '2011-06-15')
            const body = new URLSearchParams({
                DurationSeconds: String(expiresSeconds),
                Policy: policy,
                Version: '2011-06-15',
            }).toString()
            const payloadHash = await sha256Hex(body)
            const headers = await signAwsV4Request({
                url: url.toString(),
                method: 'POST',
                headers: {
                    'content-type': 'application/x-www-form-urlencoded',
                    'x-amz-content-sha256': payloadHash,
                },
                body,
                payloadHash,
                region: config.region,
                service: 'sts',
                credentials,
                date: now(),
            })

            let response: S3FetchResponse
            try {
                response = await http(url.toString(), {
                    method: 'POST',
                    headers,
                    body: encoder.encode(body),
                })
            } catch (cause) {
                throw new MinioAdminRequestError(
                    0,
                    null,
                    cause instanceof Error
                        ? safeText(cause.message)
                        : 'transport failure'
                )
            }
            const xml = bounded(await response.text())
            if (!response.ok) {
                throw new MinioAdminRequestError(
                    response.status,
                    xmlTag(xml, 'Code'),
                    safeText(xmlTag(xml, 'Message') ?? '')
                )
            }

            const credentialsXml = xmlTag(xml, 'Credentials')
            if (credentialsXml === null) {
                throw new MinioAdminRequestError(
                    response.status,
                    'MalformedResponse',
                    'AssumeRole returned no credentials'
                )
            }
            const accessKeyId = xmlTag(credentialsXml, 'AccessKeyId')
            const secretAccessKey = xmlTag(credentialsXml, 'SecretAccessKey')
            const sessionToken = xmlTag(credentialsXml, 'SessionToken')
            if (
                accessKeyId === null ||
                secretAccessKey === null ||
                sessionToken === null
            ) {
                throw new MinioAdminRequestError(
                    response.status,
                    'MalformedResponse',
                    'AssumeRole credentials are incomplete'
                )
            }
            return {
                ok: true,
                policy,
                credentials: {
                    accessKeyId,
                    secretAccessKey,
                    sessionToken,
                    expiresAt: xmlTag(credentialsXml, 'Expiration'),
                },
            }
        }

    const revokeBucketCredentials: BucketCredentialIssuer['revokeBucketCredentials'] =
        (input) => {
            if (input.accessKeyId.trim() === '') {
                return Promise.resolve({
                    ok: false,
                    unsupported: false,
                    reason: 'An access key id is required',
                })
            }
            return Promise.resolve({
                ok: false,
                unsupported: true,
                reason: 'MinIO temporary credentials expire automatically; the platform records the replaced access key id as revoked and stops handing it out',
            })
        }

    return { issueBucketCredentials, revokeBucketCredentials }
}

/**
 * An inline STS session policy limited to one bucket (and one prefix, when the
 * bucket has one). `ListBucket` needs the bucket ARN; object actions need the
 * `/*` form.
 */
export function buildBucketSessionPolicy(
    bucketName: string,
    prefix: string | null
): string {
    const objectResource =
        prefix === null || prefix === ''
            ? `arn:aws:s3:::${bucketName}/*`
            : `arn:aws:s3:::${bucketName}/${prefix}/*`
    const listStatement: Record<string, unknown> = {
        Effect: 'Allow',
        Action: ['s3:ListBucket', 's3:GetBucketLocation'],
        Resource: `arn:aws:s3:::${bucketName}`,
        ...(prefix === null || prefix === ''
            ? {}
            : { Condition: { StringLike: { 's3:prefix': [`${prefix}/*`] } } }),
    }
    return JSON.stringify({
        Version: '2012-10-17',
        Statement: [
            listStatement,
            {
                Effect: 'Allow',
                Action: [
                    's3:GetObject',
                    's3:PutObject',
                    's3:DeleteObject',
                    's3:AbortMultipartUpload',
                    's3:ListMultipartUploadParts',
                ],
                Resource: objectResource,
            },
        ],
    })
}

function assertBucket(name: string): string {
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name)) {
        throw new TypeError(
            'MinIO admin: bucket must be 3-63 lowercase letters, digits, dots or dashes'
        )
    }
    return name
}

function clampStsSeconds(value: number | undefined): number {
    if (value === undefined) return DEFAULT_STS_SECONDS
    if (!Number.isSafeInteger(value)) {
        throw new TypeError('MinIO admin: expiry must be a whole number')
    }
    return Math.min(Math.max(value, MIN_STS_SECONDS), MAX_STS_SECONDS)
}

function bounded(value: string): string {
    return value.length > MAX_XML_CHARS ? value.slice(0, MAX_XML_CHARS) : value
}

function xmlTag(xml: string, tag: string): string | null {
    const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)
    return match === null ? null : xmlUnescape(match[1] ?? '')
}

function xmlUnescape(value: string): string {
    return value
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&')
}

function safeText(value: string): string {
    return value.trim().replace(/\s+/g, ' ').slice(0, 200)
}

const encoder = new TextEncoder()

function defaultFetch(
    url: string,
    init: {
        readonly method: string
        readonly headers: Record<string, string>
        readonly body?: Uint8Array
    }
): Promise<S3FetchResponse> {
    return globalThis.fetch(url, {
        method: init.method,
        headers: init.headers,
        ...(init.body === undefined ? {} : { body: new Uint8Array(init.body) }),
    })
}
