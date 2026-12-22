import { evaluateCondition } from './conditions'

import type { Permission } from './definition'
import type {
    CapabilitySet,
    Condition,
    ConditionRefusal,
    Decision,
    Facts,
    Scope,
} from './types'

/**
 * The decision, and it is PURE.
 *
 * Order: an explicit condition that does not hold is a deny; otherwise the permission must be in the resolved set. There
 * is deliberately **no role check and no bypass here** — `superAdmin` is simply a role whose capability set contains
 * everything, so an operator can see exactly what it holds, and a bug in a role cannot grant "everything" implicitly.
 * The deny-first ordering lives in the resolver (a deny grant removes a permission); this function stays total and
 * trivially testable.
 */
export function decide(input: {
    readonly permission: Permission
    readonly scope: Scope
    readonly capabilities: CapabilitySet
    readonly facts: Facts
    readonly condition?: Condition
}): Decision {
    const { permission, scope, capabilities, facts, condition } = input

    if (!capabilities.permissions.includes(permission)) {
        return {
            allowed: false,
            reason:
                capabilities.sources.length === 0
                    ? 'no grant in this scope'
                    : 'not granted in this scope',
            permission,
            scope,
        }
    }

    if (condition !== undefined) {
        const verdict = evaluateCondition(condition, facts)
        if (!verdict.ok) {
            return {
                allowed: false,
                reason: verdict.reason,
                permission,
                scope,
                conditionRefusal: verdict.refusal,
            }
        }
    }

    return {
        allowed: true,
        reason: `granted by ${capabilities.sources.join(', ') || 'a direct permission'}`,
        permission,
        scope,
        conditionRefusal: null,
    }
}

/** Whether a capability set allows a permission, with no I/O — the function the web calls on its own session. */
export function can(
    capabilities: CapabilitySet | readonly Permission[],
    permission: Permission
): boolean {
    const permissions = Array.isArray(capabilities)
        ? capabilities
        : (capabilities as CapabilitySet).permissions
    return (permissions as readonly Permission[]).includes(permission)
}

/** The reason a condition refuses the call, or null when it holds. Exported for the explain output. */
export function conditionFailure(
    condition: Condition | undefined,
    facts: Facts
): string | null {
    if (condition === undefined) return null
    const verdict = evaluateCondition(condition, facts)
    return verdict.ok ? null : verdict.reason
}

/** The typed refusal code a condition produces, or null when it holds. */
export function conditionRefusal(
    condition: Condition | undefined,
    facts: Facts
): ConditionRefusal | null {
    if (condition === undefined) return null
    const verdict = evaluateCondition(condition, facts)
    return verdict.ok ? null : verdict.refusal
}
