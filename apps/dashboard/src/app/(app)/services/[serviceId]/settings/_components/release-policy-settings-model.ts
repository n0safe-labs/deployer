import type {
    ReleasePolicyRecord,
    ReleasePolicyWriteInput,
} from '@deployer/bff-contracts'

import { emptySource, type SourceDecl } from '@/domains/source/model'
import {
    releasePolicyFrom,
    releasePolicyWriteOf,
    triggerForMode,
    type ReleasePolicy,
} from '@/domains/source/models/rules'

/**
 * The minimal source declaration the release-policy editor needs on an existing
 * service settings page. The service row does not carry its provider here, so
 * the draft's mode picks a family that exposes that mode (image vs git); the
 * policy's own branch/tag values are kept.
 */
export function releasePolicySourceOf(
    policy: Pick<ReleasePolicy, 'mode' | 'branch' | 'tag'>
): SourceDecl {
    const base = emptySource(policy.mode === 'image' ? 'ghcr' : 'github')
    return {
        ...base,
        refType: policy.mode === 'tag' ? 'tag' : base.refType,
        ref:
            policy.mode === 'tag'
                ? policy.tag.trim() || 'v*'
                : policy.mode === 'push'
                  ? policy.branch.trim() || 'main'
                  : base.ref,
        trigger: triggerForMode(policy.mode),
    }
}

export function releasePolicyDraftOf(
    record: ReleasePolicyRecord
): ReleasePolicy {
    return releasePolicyFrom(record, releasePolicySourceOf(record.policy))
}

export function releasePolicySaveBody(
    draft: ReleasePolicy,
    version: number
): ReleasePolicyWriteInput {
    return releasePolicyWriteOf(draft, version)
}

function errorText(error: unknown): string {
    if (error instanceof Error) return error.message
    if (typeof error === 'object' && error !== null) {
        const record = error as {
            message?: unknown
            data?: { message?: unknown } | null
        }
        if (typeof record.message === 'string') return record.message
        if (typeof record.data?.message === 'string') return record.data.message
    }
    return String(error)
}

/** True when the server refused a stale write because the policy version moved. */
export function isReleasePolicyConflict(error: unknown): boolean {
    return /changed since it was read|expected version|version conflict/i.test(
        errorText(error)
    )
}

export function releasePolicySaveError(error: unknown): string {
    const text = errorText(error)
    return text.trim() === '' ? 'The release policy could not be saved.' : text
}
