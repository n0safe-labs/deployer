import type { CatalogueRole } from '@deployer/auth/permissions'

/**
 * The authorization boot invariant (`SEC-081`).
 *
 * With the `superAdmin` bypass gone, a catalogue with no usable owner denies everyone and there is no UI path back.
 * The process may still start — the host CLI is the escape — but readiness must say so instead of serving a platform
 * nobody can administer.
 *
 * The check is pure so the identity seeder can run it and a spec can prove the negative cases.
 */
export type AuthzBootViolation = {
    readonly code: 'no-roles' | 'no-superAdmin' | 'no-active-owner'
    readonly message: string
}

export type AuthzBootState = {
    readonly roles: readonly CatalogueRole[]
    /** Active, non-banned accounts holding the platform `superAdmin` role. */
    readonly activeOwners: number
}

export function authzBootViolations(
    state: AuthzBootState
): readonly AuthzBootViolation[] {
    const violations: AuthzBootViolation[] = []

    if (state.roles.length === 0) {
        violations.push({
            code: 'no-roles',
            message: 'the roles table is empty: the catalogue was never seeded',
        })
    }

    const hasOwnerRole = state.roles.some(
        (role) => role.name === 'superAdmin' && role.permissions.length > 0
    )
    if (!hasOwnerRole) {
        violations.push({
            code: 'no-superAdmin',
            message:
                'no `superAdmin` role with permissions: nobody can administer the platform',
        })
    }

    if (state.activeOwners < 1) {
        violations.push({
            code: 'no-active-owner',
            message:
                'no active account holds `superAdmin`: recover with `deployer authz recover --grant-owner <email>`',
        })
    }

    return violations
}

export type AuthzBootReadiness = {
    readonly ready: boolean
    readonly violations: readonly AuthzBootViolation[]
}

let readiness: AuthzBootReadiness | null = null

/** Record the result of the boot check; a readiness indicator reads it. */
export function installAuthzBootReadiness(
    state: AuthzBootState
): AuthzBootReadiness {
    const violations = authzBootViolations(state)
    readiness = { ready: violations.length === 0, violations }
    return readiness
}

/** The last recorded boot state, or `null` before the seeder ran. */
export function authzBootReadiness(): AuthzBootReadiness | null {
    return readiness
}

/** Forget it; used by specs. */
export function clearAuthzBootReadiness(): void {
    readiness = null
}
