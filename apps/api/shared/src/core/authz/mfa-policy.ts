import {
    mfaPolicyApplies,
    mfaPolicyRefusal,
    mfaSatisfies,
    type MfaPolicy,
    type MfaPolicyFactor,
} from '@deployer/auth/authz'

export { mfaPolicyApplies, mfaPolicyRefusal, mfaSatisfies }

/**
 * Effective organization/platform MFA policy (`AUTH-064`, H06).
 *
 * The platform row is a floor and an organization row is a ceiling on top of it.
 * An organization can require more (a stricter factor, more named roles or
 * projects) but can never remove the platform requirement. The merge is pure so
 * the identity service (validating writes) and the runtime enforcement follow-up
 * (merging rows per request/session) agree on one answer.
 */

const FACTOR_STRENGTH: Readonly<Record<MfaPolicyFactor, number>> = {
    either: 0,
    totp: 1,
    passkey: 2,
}

/** Strictness rank: passkey > totp > either. */
export function mfaPolicyFactorRank(factor: MfaPolicyFactor): number {
    return FACTOR_STRENGTH[factor]
}

function strictestFactor(
    a: MfaPolicyFactor,
    b: MfaPolicyFactor
): MfaPolicyFactor {
    return FACTOR_STRENGTH[a] >= FACTOR_STRENGTH[b] ? a : b
}

/**
 * Combine two role/project universes. Empty means "everyone", which is stricter
 * than any named subset, so an empty list on either side keeps the universe.
 * Otherwise adding named values is stricter, so the union is the effective scope.
 */
function mergeUniverse(
    a: readonly string[],
    b: readonly string[]
): readonly string[] {
    if (a.length === 0 || b.length === 0) return []
    const merged = [...a]
    for (const item of b) {
        if (!merged.includes(item)) merged.push(item)
    }
    return merged
}

function clonePolicy(policy: MfaPolicy): MfaPolicy {
    return {
        enabled: policy.enabled,
        factor: policy.factor,
        roles: [...policy.roles],
        projects: [...policy.projects],
        ...(policy.updatedAt === undefined
            ? {}
            : { updatedAt: policy.updatedAt }),
        ...(policy.updatedBy === undefined
            ? {}
            : { updatedBy: policy.updatedBy }),
    }
}

function disabledDefault(): MfaPolicy {
    return { enabled: false, factor: 'either', roles: [], projects: [] }
}

/**
 * Merge the platform floor and the organization ceiling into the policy that is
 * actually enforced.
 *
 * - platform enabled + organization enabled: enabled, strictest factor, union
 *   (or universe) of roles and projects;
 * - platform enabled + organization absent/disabled: platform unchanged;
 * - platform absent/disabled + organization enabled: organization;
 * - both absent/disabled: disabled default.
 */
export function mergeMfaPolicies(
    platform: MfaPolicy | null | undefined,
    organization: MfaPolicy | null | undefined
): MfaPolicy {
    const floor = platform ?? null
    const ceiling = organization ?? null
    const floorActive = floor?.enabled === true
    const ceilingActive = ceiling?.enabled === true

    if (floorActive && ceilingActive) {
        return {
            enabled: true,
            factor: strictestFactor(floor.factor, ceiling.factor),
            roles: mergeUniverse(floor.roles, ceiling.roles),
            projects: mergeUniverse(floor.projects, ceiling.projects),
            ...(ceiling.updatedAt === undefined
                ? floor.updatedAt === undefined
                    ? {}
                    : { updatedAt: floor.updatedAt }
                : { updatedAt: ceiling.updatedAt }),
            ...(ceiling.updatedBy === undefined
                ? floor.updatedBy === undefined
                    ? {}
                    : { updatedBy: floor.updatedBy }
                : { updatedBy: ceiling.updatedBy }),
        }
    }
    if (floorActive) return clonePolicy(floor)
    if (ceilingActive) return clonePolicy(ceiling)
    return disabledDefault()
}

function weakensNamedScope(
    floor: readonly string[],
    ceiling: readonly string[]
): boolean {
    // An empty organization list covers everyone, so it cannot narrow the floor.
    if (ceiling.length === 0) return false
    // The floor covers everyone; any named subset is narrower.
    if (floor.length === 0) return true
    return floor.some((item) => !ceiling.includes(item))
}

/**
 * Why an organization policy would weaken the platform floor, or `null` when it
 * is absent or at least as strict. Used to reject a weakening write with a typed
 * validation error naming the floor instead of silently storing a misleading row.
 */
export function mfaPolicyWeakensFloor(
    platform: MfaPolicy | null | undefined,
    organization: MfaPolicy | null | undefined
): string | null {
    const floor = platform ?? null
    const ceiling = organization ?? null
    if (!floor?.enabled) return null
    if (ceiling === null) return null
    if (!ceiling.enabled) {
        return 'the organization policy disables the platform MFA floor'
    }
    if (
        mfaPolicyFactorRank(ceiling.factor) < mfaPolicyFactorRank(floor.factor)
    ) {
        return `organization factor "${ceiling.factor}" is weaker than the platform floor "${floor.factor}"`
    }
    if (weakensNamedScope(floor.roles, ceiling.roles)) {
        return 'organization roles do not cover every role required by the platform floor'
    }
    if (weakensNamedScope(floor.projects, ceiling.projects)) {
        return 'organization projects do not cover every project required by the platform floor'
    }
    return null
}
