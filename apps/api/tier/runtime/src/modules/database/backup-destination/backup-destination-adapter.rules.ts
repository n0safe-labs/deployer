import type {
    BackupDestinationAdapterDependencyMissing,
    BackupDestinationAdapterInput,
    BackupDestinationAdapterTestResult,
} from './backup-destination-adapter.types'

export const ADAPTER_TIMEOUT_MS = 5_000
export const ADAPTER_REASON_MAX = 500

function hasControlCharacters(value: string): boolean {
    for (const char of value) {
        const code = char.charCodeAt(0)
        if (code < 0x20 || code === 0x7f) return true
    }
    return false
}

const S3_KINDS = new Set(['s3', 'r2', 'b2', 'minio'])

export function isS3CompatibleKind(
    kind: BackupDestinationAdapterInput['kind']
): boolean {
    return S3_KINDS.has(kind)
}

export function defaultRegionFor(
    kind: BackupDestinationAdapterInput['kind']
): string {
    return kind === 'r2' ? 'auto' : 'us-east-1'
}

export function defaultSftpPort(port: number | null | undefined): number {
    return port ?? 22
}

export function dependencyMissing(input: {
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}): BackupDestinationAdapterDependencyMissing {
    return {
        status: 'dependency_missing',
        dependency: input.dependency,
        manualPath: boundReason(input.manualPath, 400),
        reason: boundReason(input.reason),
    }
}

export function boundReason(value: string, max = ADAPTER_REASON_MAX): string {
    const safe = value
        .replace(
            /(authorization|x-amz-security-token|password|privateKey|passphrase)\s*[:=]\s*[^\s,;]+/gi,
            '$1=[redacted]'
        )
        .replace(/\s+/g, ' ')
        .trim()
    if (safe === '')
        return 'the backup destination adapter failed without a message'
    return safe.length > max ? `…${safe.slice(-max)}` : safe
}

export function validateS3Input(
    input: BackupDestinationAdapterInput
): string | null {
    if (
        input.endpoint === null ||
        input.endpoint === undefined ||
        input.endpoint.trim() === ''
    ) {
        return 'endpoint is required for this S3-compatible destination'
    }
    let url: URL
    try {
        url = new URL(input.endpoint)
    } catch {
        return 'endpoint must be an http(s) URL'
    }
    if (
        (url.protocol !== 'http:' && url.protocol !== 'https:') ||
        url.username !== '' ||
        url.password !== '' ||
        url.search !== '' ||
        url.hash !== ''
    ) {
        return 'endpoint must be an http(s) URL without credentials, query or fragment'
    }
    if (
        input.bucket === null ||
        input.bucket === undefined ||
        input.bucket.trim() === ''
    ) {
        return 'bucket is required for this S3-compatible destination'
    }
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(input.bucket.trim())) {
        return 'bucket must be 3-63 lowercase letters, digits, dots or dashes'
    }
    if (
        input.accessKeyId === null ||
        input.accessKeyId === undefined ||
        input.accessKeyId.trim() === ''
    ) {
        return 'accessKeyId is required for this S3-compatible destination'
    }
    const secret = input.credentials.secretAccessKey
    if (secret === undefined || secret.trim() === '') {
        return 'secretAccessKey is required for this S3-compatible destination'
    }
    return null
}

export function validateNfsInput(
    input: BackupDestinationAdapterInput
): string | null {
    const mountPath = input.mountPath?.trim() ?? ''
    if (mountPath === '') return 'mountPath is required for an NFS destination'
    if (mountPath.includes('\u0000') || /[\r\n]/.test(mountPath)) {
        return 'mountPath contains invalid control characters'
    }
    if (!mountPath.startsWith('/')) {
        return 'mountPath must be an absolute path'
    }
    const remotePath = input.remotePath?.trim() ?? ''
    if (remotePath.includes('..') || remotePath.startsWith('/')) {
        return 'remotePath must be a relative path without .. segments'
    }
    return null
}

export function validateSftpInput(
    input: BackupDestinationAdapterInput
): string | null {
    const host = input.host?.trim() ?? ''
    if (host === '' || /\s/.test(host) || hasControlCharacters(host)) {
        return 'host is required and must be a hostname or IP address'
    }
    if (host.includes('@') || host.includes('://') || host.includes('/')) {
        return 'host must be a bare hostname or IP address'
    }
    const username = input.username?.trim() ?? ''
    if (username === '' || /\s/.test(username) || hasControlCharacters(username)) {
        return 'username is required for an SFTP destination'
    }
    const port = input.port ?? 22
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
        return 'port must be between 1 and 65535'
    }
    const remotePath = input.remotePath?.trim() ?? '/'
    if (remotePath.includes('\u0000') || /[\r\n]/.test(remotePath)) {
        return 'remotePath contains invalid control characters'
    }
    if (!remotePath.startsWith('/')) {
        return 'remotePath must be an absolute path'
    }
    const hasPassword = (input.credentials.password ?? '') !== ''
    const hasKey = (input.credentials.privateKey ?? '') !== ''
    if (!hasPassword && !hasKey) {
        return 'SFTP requires a password or privateKey credential'
    }
    return null
}

export function s3ManualPath(input: BackupDestinationAdapterInput): string {
    const bucket = input.bucket?.trim() ?? '<bucket>'
    const endpoint = input.endpoint?.trim() ?? '<endpoint>'
    const region = input.region?.trim() ?? defaultRegionFor(input.kind)
    return `aws s3 ls s3://${bucket}/ --endpoint-url ${endpoint} --region ${region}`
}

export function nfsManualPath(input: BackupDestinationAdapterInput): string {
    const mountPath = input.mountPath?.trim() ?? '<mount-path>'
    return `mount -t nfs <nfs-host>:<export> ${mountPath}`
}

export function sftpManualPath(input: BackupDestinationAdapterInput): string {
    const host = input.host?.trim() ?? '<host>'
    const username = input.username?.trim() ?? '<user>'
    const port = defaultSftpPort(input.port)
    return `sftp -P ${String(port)} ${username}@${host}`
}

export function normalizePrefix(prefix: string | null | undefined): string {
    const trimmed = (prefix ?? '')
        .trim()
        .replace(/^\/+/, '')
        .replace(/\/+$/, '')
    if (trimmed === '') return ''
    if (
        trimmed.includes('\0') ||
        trimmed.includes('\r') ||
        trimmed.includes('\n') ||
        trimmed.includes('\\') ||
        trimmed.split('/').some((s) => s === '' || s === '.' || s === '..')
    ) {
        throw new TypeError(
            'prefix must be a relative key prefix without empty, dot or backslash segments'
        )
    }
    return `${trimmed}/`
}

export function joinObjectKey(
    prefix: string | null | undefined,
    objectKey: string
): string {
    const cleanPrefix = normalizePrefix(prefix)
    const cleanKey = objectKey.replace(/^\/+/, '')
    if (
        cleanKey === '' ||
        cleanKey.split('/').some((s) => s === '.' || s === '..')
    ) {
        throw new TypeError('objectKey must be a safe relative key')
    }
    return `${cleanPrefix}${cleanKey}`
}

export function joinNfsPath(
    mountPath: string,
    remotePath: string,
    objectKey: string
): string {
    const root = mountPath.replace(/\/+$/, '')
    const relative = [remotePath, objectKey]
        .map((part) =>
            part.trim().replace(/^\/+/, '').replace(/\/+$/, '')
        )
        .filter((part) => part !== '')
        .join('/')
    if (relative.split('/').some((s) => s === '..' || s === '.')) {
        throw new TypeError('destination path must not contain dot segments')
    }
    return `${root}/${relative}`
}

export function mapNfsProbeResult(input: {
    readonly probe:
        | { readonly kind: 'ok' }
        | { readonly kind: 'missing' }
        | { readonly kind: 'not-directory' }
        | { readonly kind: 'denied' }
        | { readonly kind: 'failed'; readonly reason: string }
    readonly destination: BackupDestinationAdapterInput
    readonly elapsedMs: number
}): BackupDestinationAdapterTestResult {
    if (input.probe.kind === 'ok') {
        return { status: 'ok', latencyMs: input.elapsedMs }
    }
    if (
        input.probe.kind === 'missing' ||
        input.probe.kind === 'not-directory'
    ) {
        return dependencyMissing({
            dependency: `NFS mount at ${input.destination.mountPath ?? '<mount-path>'}`,
            manualPath: nfsManualPath(input.destination),
            reason:
                input.probe.kind === 'missing'
                    ? 'The NFS mount path does not exist; mount the export before testing.'
                    : 'The NFS mount path is not a directory; mount the export before testing.',
        })
    }
    if (input.probe.kind === 'denied') {
        return {
            status: 'failed',
            reason: 'The NFS mount path is not readable and writable by the runtime process.',
        }
    }
    return { status: 'failed', reason: boundReason(input.probe.reason) }
}

export async function withAdapterTimeout<T>(
    work: Promise<T>,
    timeoutMs: number,
    label: string
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            work,
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => { reject(
                            new Error(
                                `${label} timed out after ${String(timeoutMs)} ms`
                            )
                        ); },
                    timeoutMs
                )
            }),
        ])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}
