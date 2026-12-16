/**
 * Whether the viewer may administer a person at all.
 *
 * The identity service requires a platform administrator to change another account, and then a
 * strictly lower rank (the root role is exempt). The UI hides the verbs that rule will refuse;
 * when a rank is unknown it leaves them offered, because the server remains the authority and
 * hiding on a guess would remove a control that works.
 */

export interface ViewerAuthority {
    readonly role: string | null
    readonly rank: number | null
    readonly administrator: boolean
}

export interface TargetAuthority {
    readonly roleRank: number | null
    readonly isYou: boolean
}

export function mayAdministerPerson(
    viewer: ViewerAuthority | undefined,
    target: TargetAuthority
): boolean {
    if (target.isYou) return false
    // Before the overview answers, the screen does not know yet; keep the control and let the
    // server decide rather than flashing a restricted list.
    if (viewer === undefined) return true
    if (!viewer.administrator) return false
    // The root role may act on peers; everyone else must strictly outrank the target.
    if (viewer.role === 'superAdmin') return true
    if (
        typeof viewer.rank !== 'number' ||
        typeof target.roleRank !== 'number'
    ) {
        return true
    }
    return target.roleRank < viewer.rank
}

/**
 * Impersonation has one extra rule: nobody, including the root role, may impersonate a peer.
 * The server refuses `rank <= own rank` for every actor, so a same-rank target must not offer it.
 */
export function mayImpersonatePerson(
    viewer: ViewerAuthority | undefined,
    target: TargetAuthority
): boolean {
    if (!mayAdministerPerson(viewer, target)) return false
    if (viewer === undefined) return true
    if (
        typeof viewer.rank !== 'number' ||
        typeof target.roleRank !== 'number'
    ) {
        return true
    }
    return target.roleRank < viewer.rank
}

/** Revoking every session is a critical admin action: capability, rank, and step-up gate it. */
export function mayRevokeAllSessions(input: {
    readonly viewer: ViewerAuthority | undefined
    readonly target: TargetAuthority
    readonly canDeleteSessions: boolean
    readonly blocked: boolean
}): boolean {
    return (
        input.canDeleteSessions &&
        !input.blocked &&
        mayAdministerPerson(input.viewer, input.target)
    )
}
