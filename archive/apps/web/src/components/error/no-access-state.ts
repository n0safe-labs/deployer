import { getErrorType } from '@/lib/orpc/typed-errors'

/**
 * Codes that must look identical to the operator: a non-member and a missing
 * resource both get "You don't have access", so the URL cannot be used to probe
 * which projects or services exist.
 */
export function isNoAccessCode(code: string | null | undefined): boolean {
    return code === 'FORBIDDEN' || code === 'NOT_FOUND'
}

/** Same decision for a thrown ORPC error, when the client exposed its code. */
export function hasNoAccess(error: unknown): boolean {
    return isNoAccessCode(getErrorType(error))
}
