import {
    evaluatePromotion,
    resolvePromotionPolicy,
    type PromotionDecision,
    type PromotionRole,
    type PromotionTarget,
} from '@deployer/contracts-entities'

export type PromotionGateInput = {
    /** The effective service/group settings map (`promotion.*` keys). */
    readonly settings: Readonly<Record<string, unknown>> | null | undefined
    /** The caller's project role as the promotion policy names it. */
    readonly role: PromotionRole | null
    readonly target: PromotionTarget
}

/**
 * The runtime half of the promotion gate: resolve the stored policy and evaluate it
 * for one actor/target pair. The policy model owns every rule; this projection only
 * supplies the runtime's inputs, so the API and the settings screen cannot disagree.
 */
export function decidePromotion(input: PromotionGateInput): PromotionDecision {
    return evaluatePromotion({
        policy: resolvePromotionPolicy(input.settings ?? {}),
        actor: { role: input.role },
        target: input.target,
    })
}
