import { conditionViolation, evaluateCondition } from '../authz'

import type {
    Condition,
    ConditionRefusal,
    Decision,
    Facts,
    Permission,
    PermissionViolation,
    Scope,
} from '../authz'

/**
 * The pure decision over GRANTS (`SEC-053`).
 *
 * It takes values and returns a value: no Effect, no I/O, no role-name branch. Two properties are deliberate:
 *
 * - **Deny first.** A matching deny on the lineage refuses even when an allow also matches. That is the monotonicity
 *   the property test P-DENY (SEC-095) asserts: adding a deny can only narrow.
 * - **No `superAdmin` bypass.** A grant names a role; the role's permissions come from the table the caller passes. If
 *   the table says `superAdmin` grants two permissions, that is all it grants. There is no name in this file, which is
 *   why a bug in a role cannot resurrect "everything".
 *
 * `decide` in `../authz/evaluate` stays the small decision over an already-resolved capability set. This function is
 * what produces that set: lineage walk, role expansion, conditions, expiry and the credential ceiling.
 */
export type GrantEffect = 'allow' | 'deny'

/** What a grant hands out: a role (expanded through the catalogue) or one permission. */
export type GrantTarget =
    | { readonly kind: 'role'; readonly role: string }
    | { readonly kind: 'permission'; readonly permission: string }

/** One grant row, as the resolver reads it. `expiresAt`/`revokedAt` are epoch milliseconds. */
export interface Grant {
    readonly id: string
    readonly subjectId: string
    readonly effect: GrantEffect
    readonly target: GrantTarget
    readonly scope: Scope
    readonly condition?: Condition
    readonly expiresAt?: number | null
    readonly revokedAt?: number | null
}

/** Role → permissions, as the snapshot serialises it. An absent role grants nothing. */
export type RolePermissions = Readonly<Record<string, readonly string[]>>

export type GrantDecisionCode =
    | 'allowed'
    | 'explicit-deny'
    | 'no-grant'
    | 'condition-failed'
    | 'ceiling'
    | 'expired'

export interface GrantDecision extends Decision {
    readonly code: GrantDecisionCode
    /** The grant ids that decided it: the deny that refused, or the allows that permitted. */
    readonly ruleIds: readonly string[]
    /** Snapshot-level fail-closed violations (e.g. unresolved node selectors), when the reader reported any. */
    readonly violations?: readonly PermissionViolation[]
}

export interface GrantEvaluation {
    readonly actorId: string
    readonly permission: Permission
    /** The scope the check runs in, for the decision payload. */
    readonly scope: Scope
    /** The requested scope first, then each ancestor; the platform is last. Only these scopes reach the check. */
    readonly lineage: readonly Scope[]
    readonly grants: readonly Grant[]
    readonly roles: RolePermissions
    readonly facts: Facts
    /** A credential's own limit (`AUTH-056`): the actor's grants may never exceed it. */
    readonly ceiling?: readonly string[]
}

/** The permissions a role grants. An unknown role grants NOTHING — including a deleted custom role. */
export function permissionsIn(
    roles: RolePermissions,
    role: string
): readonly string[] {
    return roles[role] ?? []
}

/** Whether a grant is alive at `now`: not revoked, not expired. */
export function isLive(grant: Grant, now: number): boolean {
    if (grant.revokedAt !== null && grant.revokedAt !== undefined) return false
    if (grant.expiresAt !== null && grant.expiresAt !== undefined) {
        return grant.expiresAt > now
    }
    return true
}

/** Whether a grant's scope is one of the scopes the request walks. The platform has no id. */
export function scopeOnLineage(
    scope: Scope,
    lineage: readonly Scope[]
): boolean {
    return lineage.some(
        (ref) =>
            ref.kind === scope.kind &&
            (ref.id ?? undefined) === (scope.id ?? undefined)
    )
}

/** The permissions one grant contributes, with roles expanded through the table. */
export function expandGrant(
    grant: Grant,
    roles: RolePermissions
): readonly string[] {
    return grant.target.kind === 'permission'
        ? [grant.target.permission]
        : permissionsIn(roles, grant.target.role)
}

/** The live grants for one subject that sit on the request's lineage. */
export function liveGrantsFor(
    grants: readonly Grant[],
    subjectId: string,
    lineage: readonly Scope[],
    now: number
): readonly Grant[] {
    return grants.filter(
        (grant) =>
            grant.subjectId === subjectId &&
            isLive(grant, now) &&
            scopeOnLineage(grant.scope, lineage)
    )
}

/** The one decision. Pure: `now` comes in on the facts, never from the clock here. */
export function evaluate(input: GrantEvaluation): GrantDecision {
    const { permission, scope, lineage, grants, roles, facts } = input

    if (input.ceiling !== undefined && !input.ceiling.includes(permission)) {
        return {
            allowed: false,
            code: 'ceiling',
            reason: 'the credential ceiling does not include this permission',
            permission,
            scope,
            ruleIds: [],
        }
    }

    const candidates = grants
        .filter(
            (grant) =>
                grant.subjectId === input.actorId &&
                scopeOnLineage(grant.scope, lineage)
        )
        .map((grant) => ({ grant, permissions: expandGrant(grant, roles) }))
        .filter(({ permissions }) => permissions.includes(permission))

    const matching = candidates.filter(({ grant }) => isLive(grant, facts.now))

    const verdictOf = (grant: Grant) =>
        grant.condition === undefined
            ? ({ ok: true } as const)
            : evaluateCondition(grant.condition, facts)

    // 1. A matching deny wins over every allow. A deny whose condition is not met does not apply; a deny whose
    //    condition cannot be evaluated (unknown/missing fact) stays fail-closed.
    const denies = matching.filter(({ grant }) => grant.effect === 'deny')
    const activeDeny = denies.find(({ grant }) => {
        const verdict = verdictOf(grant)
        return !verdict.ok && verdict.refusal === 'condition-not-met'
            ? false
            : true
    })
    if (activeDeny !== undefined) {
        const verdict = verdictOf(activeDeny.grant)
        if (verdict.ok) {
            return {
                allowed: false,
                code: 'explicit-deny',
                reason: `denied by grant ${activeDeny.grant.id}`,
                permission,
                scope,
                ruleIds: [activeDeny.grant.id],
                conditionRefusal: null,
                violations: [],
            }
        }
        return {
            allowed: false,
            code: 'explicit-deny',
            reason: `denied by grant ${activeDeny.grant.id}`,
            permission,
            scope,
            ruleIds: [activeDeny.grant.id],
            conditionRefusal: verdict.refusal,
            violations: [
                conditionViolation({
                    refusal: verdict.refusal,
                    permission,
                    grantId: activeDeny.grant.id,
                    detail: verdict.reason,
                }),
            ],
        }
    }

    // 2. At least one allow whose condition holds.
    const allows = matching.filter(({ grant }) => grant.effect === 'allow')
    const granted: { grant: Grant }[] = []
    let refused: {
        grant: Grant
        refusal: ConditionRefusal
        reason: string
    } | null = null
    for (const candidate of allows) {
        const verdict = verdictOf(candidate.grant)
        if (verdict.ok) {
            granted.push(candidate)
            continue
        }
        refused ??= {
            grant: candidate.grant,
            refusal: verdict.refusal,
            reason: verdict.reason,
        }
    }
    if (granted.length === 0) {
        if (refused === null) {
            // Nothing live, but the grant exists: the expiry is the reason, which is what the explain output needs.
            return {
                allowed: false,
                code: candidates.length === 0 ? 'no-grant' : 'expired',
                reason:
                    candidates.length === 0
                        ? 'no grant in this scope'
                        : 'every matching grant is revoked or expired',
                permission,
                scope,
                ruleIds: candidates.map(({ grant }) => grant.id),
                conditionRefusal: null,
            }
        }
        return {
            allowed: false,
            code: 'condition-failed',
            reason: refused.reason,
            permission,
            scope,
            ruleIds: [refused.grant.id],
            conditionRefusal: refused.refusal,
            violations: [
                conditionViolation({
                    refusal: refused.refusal,
                    permission,
                    grantId: refused.grant.id,
                    detail: refused.reason,
                }),
            ],
        }
    }

    return {
        allowed: true,
        code: 'allowed',
        reason: `granted by ${granted.map(({ grant }) => grant.id).join(', ')}`,
        permission,
        scope,
        ruleIds: granted.map(({ grant }) => grant.id),
        conditionRefusal: null,
        violations: [],
    }
}
