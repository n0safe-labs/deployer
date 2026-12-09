/**
 * What an impersonated session may do, as a pure decision.
 *
 * Better Auth owns the session fields; the screens may not re-derive them differently.
 * Read-only is the default (`DEC-AUTH-25`): a session that names an impersonator is
 * read-only unless the server's step-up flag is exactly `true`.
 */

export interface SessionImpersonationFields {
    readonly impersonatedBy?: string | null | undefined
    readonly impersonationWrites?: boolean | null | undefined
}

export interface ImpersonationState {
    readonly impersonating: boolean
    readonly writesEnabled: boolean
    /** Credential and data controls must be disabled while this is true. */
    readonly readOnly: boolean
    /** The account being impersonated, when the session names one. */
    readonly impersonatedBy: string | null
}

export function impersonationState(
    session: SessionImpersonationFields | null | undefined
): ImpersonationState {
    const impersonatedBy =
        typeof session?.impersonatedBy === 'string' &&
        session.impersonatedBy.length > 0
            ? session.impersonatedBy
            : null
    const impersonating = impersonatedBy !== null
    const writesEnabled = impersonating && session?.impersonationWrites === true
    return {
        impersonating,
        writesEnabled,
        readOnly: impersonating && !writesEnabled,
        impersonatedBy,
    }
}
