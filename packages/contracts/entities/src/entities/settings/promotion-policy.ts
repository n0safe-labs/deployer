/**
 * The ONE interpretation of the stored promotion policy (`promotion.*` settings).
 *
 * The settings blob is written section by section, so a service may carry none of these keys
 * or a value written before the schema bounded it. The gate enforces what this returns, so a
 * malformed value can only ever make promotion stricter: a non-boolean is never consent, an
 * unknown role is not a grant, and a value that is not a list falls back to the default.
 */

export const PROMOTION_ROLE_VALUES = [
    'owner',
    'maintainer',
    'deployer',
    'member',
] as const

export type PromotionRole = (typeof PROMOTION_ROLE_VALUES)[number]

export const PROMOTION_TARGET_KINDS = [
    'stable',
    'preview',
    'ephemeral',
] as const

export type PromotionTargetKind = (typeof PROMOTION_TARGET_KINDS)[number]

export type PromotionPolicy = {
    readonly enabled: boolean
    readonly allowedRoles: readonly PromotionRole[]
    readonly targetKinds: readonly PromotionTargetKind[]
}

/** Opt-in and default-disabled: promotion is only available when a service turns it on. */
export const PROMOTION_POLICY_DEFAULTS = {
    enabled: false,
    allowedRoles: ['owner', 'maintainer'],
    targetKinds: [],
} as const satisfies PromotionPolicy

export type PromotionActor = {
    readonly role: string | null
    readonly capabilities?: readonly string[]
}

export type PromotionTarget = {
    readonly name?: string | null
    readonly kind?: string | null
}

export type PromotionDenialCode =
    'disabled' | 'no-role' | 'capability' | 'role' | 'target'

export type PromotionDecision =
    | { readonly allowed: true }
    | {
          readonly allowed: false
          readonly code: PromotionDenialCode
          readonly reason: string
      }

/** The capability a caller must hold when the caller supplies its capability set. */
export const PROMOTE_CAPABILITY = 'deployment:promote'

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const isPromotionRole = (value: unknown): value is PromotionRole =>
    PROMOTION_ROLE_VALUES.some((role) => role === value)

const isPromotionTargetKind = (value: unknown): value is PromotionTargetKind =>
    PROMOTION_TARGET_KINDS.some((kind) => kind === value)

/** `null` means "not a list, use the default"; an empty list is a decision and is kept. */
const rolesOf = (value: unknown): readonly PromotionRole[] | null =>
    Array.isArray(value) ? value.filter(isPromotionRole) : null

const targetKindsOf = (
    value: unknown
): readonly PromotionTargetKind[] | null =>
    Array.isArray(value) ? value.filter(isPromotionTargetKind) : null

export function resolvePromotionPolicy(
    values: Readonly<Record<string, unknown>>
): PromotionPolicy {
    const blob = isRecord(values) ? values : {}
    const allowedRoles = rolesOf(blob['promotion.allowedRoles'])
    const targetKinds = targetKindsOf(blob['promotion.targetKinds'])
    return {
        // Only a real boolean true opts in; a stored 'true' is not a decision.
        enabled: blob['promotion.enabled'] === true,
        allowedRoles: allowedRoles ?? PROMOTION_POLICY_DEFAULTS.allowedRoles,
        targetKinds: targetKinds ?? PROMOTION_POLICY_DEFAULTS.targetKinds,
    }
}

const deny = (
    code: PromotionDenialCode,
    reason: string
): PromotionDecision => ({ allowed: false, code, reason })

/**
 * Whether an actor may promote into a target, and the reason when it may not.
 *
 * Order is deliberate: a disabled gate answers before the actor is inspected, and a missing
 * capability answers before the role list so a caller cannot learn which role would have
 * allowed it. The messages are UI-ready and name only what the caller already knows.
 */
export function evaluatePromotion(input: {
    readonly policy: PromotionPolicy
    readonly actor: PromotionActor
    readonly target?: PromotionTarget | null
}): PromotionDecision {
    const { policy, actor, target } = input

    if (!policy.enabled) {
        return deny(
            'disabled',
            'Promotion is disabled for this service or group.'
        )
    }

    const role = actor.role
    if (role === null) {
        return deny('no-role', 'A project role is required to promote.')
    }

    const capabilities = actor.capabilities
    if (
        Array.isArray(capabilities) &&
        !capabilities.includes(PROMOTE_CAPABILITY)
    ) {
        return deny(
            'capability',
            'This account is not allowed to promote deployments.'
        )
    }

    if (!policy.allowedRoles.some((allowed) => allowed === role)) {
        if (policy.allowedRoles.length === 0) {
            return deny('role', 'No role is allowed to promote this service.')
        }
        return deny(
            'role',
            `The ${role} role cannot promote this service. Allowed roles: ${policy.allowedRoles.join(', ')}.`
        )
    }

    if (
        target !== null &&
        target !== undefined &&
        policy.targetKinds.length > 0 &&
        !policy.targetKinds.some((kind) => kind === target.kind)
    ) {
        return deny(
            'target',
            `Promotions can only target ${policy.targetKinds.join(', ')} environments.`
        )
    }

    return { allowed: true }
}
