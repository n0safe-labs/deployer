/**
 * Which release actions the caller's project role allows.
 *
 * The runtime decides approve/cancel/rollback/break-glass by project role: owners and
 * maintainers decide approvals; owners, maintainers and deployers deploy, cancel and roll
 * back; a member is read-only; break-glass needs an owner (or a platform operator, which is
 * an additional allowance the caller adds from the global capability read).
 *
 * This is the display half only: a `true` here never grants anything, it just keeps a control
 * on screen. The server remains the authority and refuses what the role does not allow.
 */

export type ReleaseProjectRole = 'owner' | 'maintainer' | 'deployer' | 'member'

export interface ReleaseAuthority {
    readonly canDeploy: boolean
    readonly canApprove: boolean
    readonly canBreakGlass: boolean
}

/**
 * The authority for a project role, or none at all when the role is not known.
 *
 * An unknown role (`null`) fails closed: every project-scoped action is denied rather than
 * guessed. Callers that can read the server's own answer (`canCancel`, `canRetry`) may still
 * fall back to it when the role read failed, but never to a role they assumed.
 */
export function releaseAuthority(
    role: ReleaseProjectRole | null
): ReleaseAuthority {
    return {
        canDeploy:
            role === 'owner' || role === 'maintainer' || role === 'deployer',
        canApprove: role === 'owner' || role === 'maintainer',
        canBreakGlass: role === 'owner',
    }
}

/**
 * Whether this caller may replay a release from its sealed manifest.
 *
 * Replay is a deploy: it needs the same project role as starting a release, and only
 * a settled success has a manifest to copy. An unknown role yields an authority with
 * `canDeploy: false`, so the control is hidden rather than guessed.
 */
export function canReplayRelease(
    release: { status: string; inFlight: boolean },
    authority: ReleaseAuthority
): boolean {
    return (
        release.status === 'success' && !release.inFlight && authority.canDeploy
    )
}
