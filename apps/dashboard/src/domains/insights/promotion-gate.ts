/**
 * The client's half of the promotion gate.
 *
 * The server resolves the stored `promotion.*` policy and the caller's project role into the
 * `promotion` block `GET /services/{serviceId}/settings` returns. The dialog never re-derives
 * that decision: it reads it, and anything it cannot read is treated as "not allowed yet".
 * Promotion is opt-in and default-disabled, so an absent block must never unlock the form.
 */

/** The `promotion` block of the service settings read. */
export interface PromotionPolicyView {
    readonly enabled: boolean
    readonly allowedRoles: readonly string[]
    readonly targetKinds: readonly ('stable' | 'preview' | 'ephemeral')[]
    readonly viewerRole: 'owner' | 'maintainer' | 'deployer' | 'member' | null
    readonly canPromote: boolean
    readonly disabledReason?: string
}

/** The part of an environment row the target allowlist reads. */
export interface PromotionTarget {
    readonly kind?: string | null
}

export type PromotionGate =
    | { readonly state: 'checking' }
    | { readonly state: 'unknown'; readonly reason: string }
    | { readonly state: 'blocked'; readonly reason: string }
    | { readonly state: 'allowed'; readonly promotion: PromotionPolicyView }

const UNKNOWN_REASON =
    'The promotion policy could not be checked. Reload the page before promoting.'

const DISABLED_REASON = 'Promotion is disabled for this service.'

/**
 * The one decision the dialog makes: wait, refuse with a reason, or promote.
 *
 * `pending` wins over everything so a stale cached answer cannot unlock the form while a
 * fresh read is in flight. A failed or missing read is `unknown`, never `allowed`.
 */
export function promotionGateOf(
    promotion: PromotionPolicyView | undefined,
    pending: boolean,
    failed: boolean
): PromotionGate {
    if (pending) return { state: 'checking' }
    if (failed || promotion === undefined) {
        return { state: 'unknown', reason: UNKNOWN_REASON }
    }
    if (!promotion.canPromote) {
        return {
            state: 'blocked',
            reason: promotion.disabledReason ?? DISABLED_REASON,
        }
    }
    return { state: 'allowed', promotion }
}

/**
 * Why a target environment is not selectable, or null when it is.
 *
 * An empty allowlist means every kind is open. A target without a kind cannot be matched
 * against a non-empty allowlist, so it is refused rather than assumed eligible.
 */
export function promotionTargetReason(
    target: PromotionTarget,
    promotion: PromotionPolicyView | undefined
): string | null {
    if (promotion === undefined) return null
    if (promotion.targetKinds.length === 0) return null
    if (
        typeof target.kind !== 'string' ||
        !promotion.targetKinds.some((kind) => kind === target.kind)
    ) {
        return `Promotions can only target ${promotion.targetKinds.join(', ')} environments.`
    }
    return null
}

/** The targets the policy allows, in their original order. */
export function promotableTargets<T extends PromotionTarget>(
    targets: readonly T[],
    promotion: PromotionPolicyView | undefined
): readonly T[] {
    return targets.filter(
        (target) => promotionTargetReason(target, promotion) === null
    )
}
