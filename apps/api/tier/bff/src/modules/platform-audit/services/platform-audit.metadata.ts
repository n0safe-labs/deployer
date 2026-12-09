import type { PlatformAuditMetadata } from '@deployer/nest-schema/global/platform/platform-audit'

import { canonicalAuditMetadata } from './platform-audit.hash'

/**
 * Turn whatever a caller supplied into the allowlisted metadata column.
 *
 * The column's type is not a contract with runtime input: the interceptor, a controller and a
 * future system writer all pass a plain object here. This function is the ONE place that decides
 * what survives, so a mistake in one caller cannot put a request body or a header into the audit
 * trail. `canonicalAuditMetadata` is shared with the hash so the stored row and the verified row
 * cannot disagree about the shape.
 */
export function sanitizePlatformAuditMetadata(
    metadata: unknown
): PlatformAuditMetadata {
    const [method, path, status, changedKeys] = canonicalAuditMetadata(metadata)
    const input =
        metadata !== null && typeof metadata === 'object'
            ? (metadata as Record<string, unknown>)
            : {}
    const reason =
        typeof input.reason === 'string'
            ? input.reason.trim().slice(0, 2000)
            : ''
    return {
        ...(typeof method === 'string' ? { method } : {}),
        ...(typeof path === 'string' ? { path } : {}),
        ...(typeof status === 'number' ? { status } : {}),
        ...(Array.isArray(changedKeys) ? { changedKeys } : {}),
        ...(reason === '' ? {} : { reason }),
    }
}

/** The request metadata an interceptor records: the method, path and status. */
export function requestAuditMetadata(
    method: string,
    path: string,
    status: number,
    changedKeys?: readonly string[]
): PlatformAuditMetadata {
    return sanitizePlatformAuditMetadata({
        method,
        path,
        status,
        ...(changedKeys === undefined ? {} : { changedKeys }),
    })
}
