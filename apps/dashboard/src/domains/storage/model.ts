import type {
    ServicesStorageBucketListQuery,
    ServicesStorageBucketView,
} from '@deployer/bff-contracts'
import type {
    StorageCredentialOrigin,
    StorageCredentialStatus,
    StorageCredentialView,
    StoragePolicyStatus,
    StoragePolicyView,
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
