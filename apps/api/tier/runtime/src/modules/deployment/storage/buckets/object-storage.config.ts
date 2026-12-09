/**
 * Where the platform's managed buckets live.
 *
 * Self-hosted MinIO is the default: `OBJECT_STORAGE_ENDPOINT` names the S3 API
 * (`http://minio:9000`) and the root credentials mint per-bucket access keys.
 * An operator-managed external S3 uses the same variables with
 * `OBJECT_STORAGE_BACKEND=external-s3`.
 *
 * There is no local-volume fallback. A missing endpoint or credential pair makes
 * `available: false` with a reason the service turns into an explicit failure;
 * bucket creation, presigning and the `s3` deployment binding all refuse rather
 * than pretending a volume is object storage.
 */

export type ObjectStorageBackend = 'minio' | 'external-s3'

export type ObjectStorageConfig = {
    readonly backend: ObjectStorageBackend
    /** Internal S3 API origin used for provisioning and metering. */
    readonly endpoint: string | null
    /** Origin a workload/presigned URL uses; defaults to `endpoint`. */
    readonly publicEndpoint: string | null
    readonly region: string
    readonly forcePathStyle: boolean
    /** Root/admin credential for provisioning. Never a bucket credential. */
    readonly accessKeyId: string | null
    readonly secretAccessKey: string | null
    readonly available: boolean
    /** Null when available; a bounded sentence naming the missing variable otherwise. */
    readonly reason: string | null
}

export const OBJECT_STORAGE_ENV = {
    backend: 'OBJECT_STORAGE_BACKEND',
    endpoint: 'OBJECT_STORAGE_ENDPOINT',
    publicEndpoint: 'OBJECT_STORAGE_PUBLIC_ENDPOINT',
    region: 'OBJECT_STORAGE_REGION',
    accessKeyId: 'OBJECT_STORAGE_ACCESS_KEY_ID',
    secretAccessKey: 'OBJECT_STORAGE_SECRET_ACCESS_KEY',
    forcePathStyle: 'OBJECT_STORAGE_FORCE_PATH_STYLE',
} as const

export function resolveObjectStorageConfig(
    env: Readonly<Record<string, unknown>>
): ObjectStorageConfig {
    const rawBackend = text(env, OBJECT_STORAGE_ENV.backend)
    const backend: ObjectStorageBackend =
        rawBackend === 'external-s3' ? 'external-s3' : 'minio'
    const region = text(env, OBJECT_STORAGE_ENV.region) ?? 'us-east-1'
    const endpoint = parseOrigin(text(env, OBJECT_STORAGE_ENV.endpoint))
    const publicEndpointEnv = text(env, OBJECT_STORAGE_ENV.publicEndpoint)
    const publicEndpoint =
        publicEndpointEnv === undefined
            ? { value: endpoint.value, problem: null }
            : parseOrigin(publicEndpointEnv)
    const accessKeyId = text(env, OBJECT_STORAGE_ENV.accessKeyId)
    const secretAccessKey = text(env, OBJECT_STORAGE_ENV.secretAccessKey)
    const forcePathStyle =
        parseBoolean(text(env, OBJECT_STORAGE_ENV.forcePathStyle)) ??
        backend === 'minio'

    const base = {
        backend,
        endpoint: endpoint.value,
        publicEndpoint: publicEndpoint.value,
        region,
        forcePathStyle,
        accessKeyId: accessKeyId ?? null,
        secretAccessKey: secretAccessKey ?? null,
    }

    const problem = (() => {
        if (
            rawBackend !== undefined &&
            rawBackend !== 'minio' &&
            rawBackend !== 'external-s3'
        ) {
            return `${OBJECT_STORAGE_ENV.backend} must be 'minio' or 'external-s3'`
        }
        if (!/^[a-z0-9-]+$/.test(region)) {
            return `${OBJECT_STORAGE_ENV.region} must contain only lowercase letters, digits and dashes`
        }
        if (endpoint.problem !== null) {
            return `${OBJECT_STORAGE_ENV.endpoint} ${endpoint.problem}`
        }
        if (publicEndpoint.problem !== null) {
            return `${OBJECT_STORAGE_ENV.publicEndpoint} ${publicEndpoint.problem}`
        }
        if (accessKeyId === undefined) {
            return `${OBJECT_STORAGE_ENV.accessKeyId} is required to provision managed buckets`
        }
        if (secretAccessKey === undefined) {
            return `${OBJECT_STORAGE_ENV.secretAccessKey} is required to provision managed buckets`
        }
        return null
    })()

    return {
        ...base,
        available: problem === null,
        reason: problem,
    }
}

function text(
    env: Readonly<Record<string, unknown>>,
    key: string
): string | undefined {
    const value = env[key]
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

function parseBoolean(value: string | undefined): boolean | undefined {
    if (value === undefined) return undefined
    if (value === 'true') return true
    if (value === 'false') return false
    return undefined
}

function parseOrigin(value: string | undefined): {
    readonly value: string | null
    readonly problem: string | null
} {
    if (value === undefined) {
        return {
            value: null,
            problem: 'is required (for example http://minio:9000)',
        }
    }
    let url: URL
    try {
        url = new URL(value)
    } catch {
        return { value: null, problem: 'must be an http(s) URL' }
    }
    if (
        (url.protocol !== 'http:' && url.protocol !== 'https:') ||
        url.username !== '' ||
        url.password !== '' ||
        url.search !== '' ||
        url.hash !== ''
    ) {
        return {
            value: null,
            problem:
                'must be an http(s) URL without credentials, query or fragment',
        }
    }
    const path = url.pathname.replace(/\/+$/, '')
    return { value: `${url.origin}${path}`, problem: null }
}
