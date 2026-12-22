import type {
    ServicesStorageBucketListQuery,
    ServicesStorageBucketView,
    ServicesStorageMeasureLease,
    ServicesStorageMeasureRun,
    ServicesStorageMeasureRunStatus,
    ServicesStorageMeasureRuns,
    ServicesStorageObject,
    ServicesStorageObjectDownload,
    ServicesStorageObjectListQuery,
    ServicesStorageObjectStat,
    ServicesStoragePresignedUrl,
} from '@deployer/bff-contracts'
import {
    servicesStorageObjectMaxDownloadBytes,
    servicesStorageObjectMaxUploadBytes,
} from '@deployer/bff-contracts'
import type {
    StorageCredentialOrigin,
    StorageCredentialStatus,
    StorageCredentialView,
    StoragePolicyStatus,
    StoragePolicyVisibility,
} from '@deployer/bff-contracts/modules/storage'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The object-storage screen's vocabulary.
 *
 * The runtime owns the buckets, the real S3 policy apply and the credential
 * ledger. These helpers only turn those facts into the design system's words
 * and validate a policy document before it is sent; they never infer a state
 * the contract did not report and never handle a secret.
 */

export interface StateMark {
    tone: Tone
    word: string
}

export const STORAGE_STATUS_FILTERS = [
    'all',
    'provisioning',
    'ready',
    'degraded',
    'failed',
    'deleting',
] as const
export type StorageStatusFilter = (typeof STORAGE_STATUS_FILTERS)[number]

export function bucketStatus(
    status: ServicesStorageBucketView['status']
): StateMark {
    switch (status) {
        case 'provisioning':
            return { tone: 'motion', word: 'Provisioning' }
        case 'ready':
            return { tone: 'live', word: 'Ready' }
        case 'degraded':
            return { tone: 'fault', word: 'Degraded' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'deleting':
            return { tone: 'motion', word: 'Deleting' }
    }
}

export function policyStatus(status: StoragePolicyStatus): StateMark {
    switch (status) {
        case 'pending':
            return { tone: 'motion', word: 'Pending' }
        case 'applied':
            return { tone: 'live', word: 'Applied' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'removed':
            return { tone: 'idle', word: 'Removed' }
    }
}

export function credentialStatus(status: StorageCredentialStatus): StateMark {
    switch (status) {
        case 'active':
            return { tone: 'live', word: 'Active' }
        case 'revoked':
            return { tone: 'idle', word: 'Revoked' }
        case 'expired':
            return { tone: 'idle', word: 'Expired' }
    }
}

export function visibilityLabel(visibility: StoragePolicyVisibility): string {
    return visibility === 'public-read' ? 'Public read' : 'Private'
}

export function credentialOriginLabel(origin: StorageCredentialOrigin): string {
    return origin === 'minio-sts' ? 'MinIO STS' : 'Operator IAM'
}

export function backendRevocationLabel(
    value: StorageCredentialView['backendRevocation']
): string {
    return value === 'supported'
        ? 'Revocable in the issuer account'
        : 'Recorded here only'
}

/** The bucket's key namespace, or an explicit "whole bucket". */
export function prefixLabel(prefix: string | null): string {
    return prefix === null || prefix === '' ? 'Whole bucket' : prefix
}

/** One policy document as the editor shows it; null is an empty editor. */
export function policyDocumentText(
    policy: Record<string, unknown> | null
): string {
    return policy === null ? '' : JSON.stringify(policy, null, 2)
}

/**
 * Parse the editor's text into the document the contract takes. Empty is
 * "no document" (null), which means private default or the standard public
 * statement depending on the chosen visibility. An array or scalar is refused
 * here as well as by the runtime, so the person gets a local sentence.
 */
export function parsePolicyDocument(
    text: string
):
    | { readonly ok: true; readonly value: Record<string, unknown> | null }
    | { readonly ok: false; readonly reason: string } {
    const trimmed = text.trim()
    if (trimmed === '') return { ok: true, value: null }
    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed)
    } catch {
        return {
            ok: false,
            reason: 'The policy is not valid JSON. Fix the syntax before saving.',
        }
    }
    if (
        parsed === null ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed)
    ) {
        return {
            ok: false,
            reason: 'A bucket policy must be a JSON object, not an array or a scalar.',
        }
    }
    return { ok: true, value: parsed as Record<string, unknown> }
}

/** The URL state → the runtime list query; empty filters are omitted, never sent as ''. */
export function storageBucketListQuery(input: {
    q: string
    status: StorageStatusFilter
    projectId: string
    offset: number
    limit: number
}): ServicesStorageBucketListQuery {
    const name = input.q.trim()
    return {
        limit: input.limit,
        offset: input.offset,
        ...(name === '' ? {} : { name }),
        ...(input.status === 'all' ? {} : { status: input.status }),
        ...(input.projectId === '' ? {} : { projectId: input.projectId }),
    }
}

/**
 * The runtime's "object storage is not configured" refusal: kind
 * `dependency_missing`, HTTP 424, oRPC code `FAILED_DEPENDENCY`. It is not
 * retryable and must not be rendered as a generic read error.
 */
export function isObjectStorageUnavailable(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    if (candidate.code === 'FAILED_DEPENDENCY') return true
    if (candidate.status === 424) return true
    if (candidate.data?.status === 424) return true
    return candidate.data?.code === 'FAILED_DEPENDENCY'
}

// ── Object browser (H08) ────────────────────────────────────────────────────

export const OBJECT_UPLOAD_MAX_BYTES = servicesStorageObjectMaxUploadBytes
export const OBJECT_DOWNLOAD_MAX_BYTES = servicesStorageObjectMaxDownloadBytes

export type ObjectCheck =
    | { readonly ok: true; readonly value: string }
    | { readonly ok: false; readonly reason: string }

/** Mirror of the runtime key rule so a person gets a local sentence before the call. */
export function validateObjectBrowserKey(raw: string): ObjectCheck {
    const key = raw.trim()
    if (key === '') return { ok: false, reason: 'Enter an object key.' }
    if (key.length > 1024) {
        return {
            ok: false,
            reason: 'Object key is longer than 1024 characters.',
        }
    }
    if (key.startsWith('/')) {
        return { ok: false, reason: 'Object key must not start with a slash.' }
    }
    if (key.split('/').some((segment) => segment === '..')) {
        return {
            ok: false,
            reason: 'Object key must not contain a .. segment.',
        }
    }
    if (/[\u0000-\u001f\u007f]/.test(key)) {
        return {
            ok: false,
            reason: 'Object key must not contain control characters.',
        }
    }
    return { ok: true, value: key }
}

/** A listing prefix: empty means the bucket root; no leading slash or navigation. */
export function normalizeObjectPrefix(raw: string): ObjectCheck {
    const trimmed = raw.trim()
    if (trimmed === '') return { ok: true, value: '' }
    if (trimmed.length > 512) {
        return { ok: false, reason: 'Prefix is longer than 512 characters.' }
    }
    if (trimmed.startsWith('/')) {
        return { ok: false, reason: 'Prefix must not start with a slash.' }
    }
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
        return {
            ok: false,
            reason: 'Prefix must not contain control characters.',
        }
    }
    const segments = trimmed.split('/')
    if (segments.some((segment) => segment === '.' || segment === '..')) {
        return {
            ok: false,
            reason: 'Prefix must not contain . or .. segments.',
        }
    }
    const value = segments.filter((segment) => segment !== '').join('/')
    if (value === '') return { ok: true, value: '' }
    return {
        ok: true,
        value: trimmed.endsWith('/') ? `${value}/` : value,
    }
}

export type ObjectPrefixCrumb = {
    readonly label: string
    readonly prefix: string
}

/** Clickable path crumbs for folder navigation; each crumb targets a folder prefix. */
export function objectPrefixCrumbs(prefix: string): ObjectPrefixCrumb[] {
    const normalized = normalizeObjectPrefix(prefix)
    if (!normalized.ok || normalized.value === '') return []
    const segments = normalized.value
        .split('/')
        .filter((segment) => segment !== '')
    return segments.map((segment, index) => ({
        label: segment,
        prefix: `${segments.slice(0, index + 1).join('/')}/`,
    }))
}

export function objectDisplayBytes(bytes: number | null): string {
    if (bytes === null) return 'Not reported'
    if (bytes < 1024) return `${String(bytes)} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

export type ObjectMetadataRow = {
    readonly label: string
    readonly value: string
    readonly mono: boolean
}

export function objectMetadataRows(
    stat: ServicesStorageObjectStat
): ObjectMetadataRow[] {
    return [
        { label: 'Key', value: stat.key, mono: true },
        {
            label: 'Size',
            value: objectDisplayBytes(stat.sizeBytes),
            mono: false,
        },
        {
            label: 'ETag',
            value: stat.etag ?? 'Not reported',
            mono: true,
        },
        {
            label: 'SHA-256',
            value: stat.sha256 ?? 'Not reported',
            mono: true,
        },
        {
            label: 'Content type',
            value: stat.contentType ?? 'Not reported',
            mono: false,
        },
    ]
}

export type PresignSummary = {
    readonly method: 'GET' | 'PUT'
    readonly url: string
    readonly expiresAt: string
    readonly headers: readonly {
        readonly name: string
        readonly value: string
    }[]
}

/** What the browser shows for a signed capability without storing it. */
export function objectPresignSummary(
    result: ServicesStoragePresignedUrl
): PresignSummary {
    return {
        method: result.method,
        url: result.url,
        expiresAt: result.expiresAt,
        headers: Object.entries(result.headers).map(([name, value]) => ({
            name,
            value,
        })),
    }
}

const BASE64_SHAPE =
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

export type UploadGuard =
    | {
          readonly ok: true
          readonly bodyBase64: string
          readonly sizeBytes: number
      }
    | { readonly ok: false; readonly reason: string }

/** Enforce the runtime upload limit locally and refuse malformed base64. */
export function uploadBodyGuard(
    bodyBase64: string,
    maxBytes = OBJECT_UPLOAD_MAX_BYTES
): UploadGuard {
    if (!BASE64_SHAPE.test(bodyBase64)) {
        return { ok: false, reason: 'The upload body is not valid base64.' }
    }
    const padding = bodyBase64.endsWith('==')
        ? 2
        : bodyBase64.endsWith('=')
          ? 1
          : 0
    const sizeBytes = (bodyBase64.length / 4) * 3 - padding
    if (sizeBytes > maxBytes) {
        return {
            ok: false,
            reason: `The upload is larger than the ${String(maxBytes)} byte inline limit. Use a presigned upload URL or split the object.`,
        }
    }
    return { ok: true, bodyBase64, sizeBytes }
}

export function downloadDisplayBytes(
    result: Pick<ServicesStorageObjectDownload, 'sizeBytes' | 'bodyBase64'>
): number {
    return result.sizeBytes >= 0 ? result.sizeBytes : 0
}

export type DeleteGuard =
    | {
          readonly ok: true
          readonly key: string
          readonly expectedEtag: string | null
      }
    | { readonly ok: false; readonly reason: string }

/** A delete is sent only after explicit confirmation; an ETag makes it optimistic. */
export function objectDeleteGuard(input: {
    readonly key: string
    readonly confirmed: boolean
    readonly expectedEtag?: string | null
}): DeleteGuard {
    const key = validateObjectBrowserKey(input.key)
    if (!key.ok) return key
    if (!input.confirmed) {
        return {
            ok: false,
            reason: 'Confirm the delete: it cannot be undone.',
        }
    }
    const rawEtag = input.expectedEtag ?? ''
    if (/[\u0000-\u001f\u007f]/.test(rawEtag)) {
        return { ok: false, reason: 'The expected ETag is invalid.' }
    }
    const rawTag = rawEtag.trim().replace(/^"|"$/g, '')
    if (rawTag.length > 256) {
        return { ok: false, reason: 'The expected ETag is invalid.' }
    }
    return {
        ok: true,
        key: key.value,
        expectedEtag: rawTag === '' ? null : rawTag,
    }
}

export function objectRowLabel(
    row: Pick<ServicesStorageObject, 'key'>
): string {
    return row.key
}

export function objectIsFolderPrefix(prefix: string): boolean {
    return prefix.endsWith('/')
}

export function objectListQuery(input: {
    readonly prefix: string
    readonly delimiter: string
    readonly continuationToken: string | null
    readonly limit: number
}): ServicesStorageObjectListQuery {
    const prefix = normalizeObjectPrefix(input.prefix)
    return {
        ...(prefix.ok && prefix.value !== '' ? { prefix: prefix.value } : {}),
        ...(input.delimiter === '' ? {} : { delimiter: input.delimiter }),
        ...(input.continuationToken === null || input.continuationToken === ''
            ? {}
            : { continuationToken: input.continuationToken }),
        limit: input.limit,
    }
}

// ── Measure-all runs (H08) ──────────────────────────────────────────────────

export function measureRunStatus(
    status: ServicesStorageMeasureRunStatus
): StateMark {
    switch (status) {
        case 'running':
            return { tone: 'motion', word: 'Running' }
        case 'succeeded':
            return { tone: 'live', word: 'Succeeded' }
        case 'partial':
            return { tone: 'fault', word: 'Partial' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
    }
}

export function latestMeasureRun(
    runs: readonly ServicesStorageMeasureRun[]
): ServicesStorageMeasureRun | null {
    let latest: ServicesStorageMeasureRun | null = null
    for (const run of runs) {
        if (
            latest === null ||
            new Date(run.startedAt).getTime() >
                new Date(latest.startedAt).getTime()
        ) {
            latest = run
        }
    }
    return latest
}

/** An honest one-line outcome: counts never invent success or hide truncation. */
export function measureRunSummary(run: ServicesStorageMeasureRun): string {
    const failed = run.failed.length
    const base = `${String(run.measured)} measured, ${String(failed)} failed`
    return run.truncated ? `${base}, truncated sweep` : base
}

export function activeMeasureLease(
    state: ServicesStorageMeasureRuns | undefined
): ServicesStorageMeasureLease | null {
    return state?.lease ?? null
}

export function measureRunsErrorHint(error: unknown): boolean {
    return isObjectStorageUnavailable(error)
}
