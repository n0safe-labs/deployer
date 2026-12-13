import { STEP_UP_WINDOW_SECONDS, type StepUpMethod } from '../../authz/step-up'
import { matchFilter } from '../../rules/filter-matcher/filter-matcher'

import type { Permission, Risk, Scope } from '../../authz'
import type { DFilter, FilterableScalar } from '../../rules/types'

/**
 * The guardrail engine (`SEC-069`).
 *
 * A guardrail is what an ACTION needs from whoever holds the permission — fresh TOTP, a second approver, a reason, a
 * quota — as opposed to a condition, which is what a GRANT needs from whoever holds it (`DEC-AUTH-21`: grants carry
 * `DFilter` data, actions carry code). Keeping them apart is why a grant edited in the UI can never quietly remove a
 * two-person rule.
 *
 * Policies are plain values: a list is data an `authz_policies` row can store, and the evaluator is a pure function, so
 * the combination law is provable in a table test instead of inferred from a middleware chain.
 *
 * Combining is deliberately total:
 *
 *   Deny (3) > Require (2) > Limit (1) > Pass (0)
 *
 * `Require` is a UNION, strictest per kind: a fresh step-up needs the SMALLEST window, an approval the LARGEST count and
 * the SHORTEST TTL. A weaker policy can never relax a stronger one; the failure mode of adding a policy is "more
 * friction", never "less".
 */

/** One extra proof an action needs. */
export type GuardrailRequirement =
    /** A step-up proof no older than `maxAgeSec`, produced by one of `methods`. */
    | {
          readonly kind: 'step-up'
          readonly maxAgeSec: number
          readonly methods: readonly StepUpMethod[]
      }
    /**
     * A second pair of eyes (`SEC-072`). The approval is bound to the exact action by its hash; `count` distinct people
     * must say yes, `excludeRequester` refuses the requester's own vote, and it expires after `ttlSec`.
     */
    | {
          readonly kind: 'approval'
          readonly count: number
          readonly ttlSec: number
          readonly excludeRequester: boolean
      }
    /** A stated reason, at least `minLength` characters: the audit row must say WHY. */
    | { readonly kind: 'reason'; readonly minLength: number }
    /** The same actor may perform this action at most once per `seconds`. */
    | { readonly kind: 'cooldown'; readonly seconds: number }

export interface GuardrailLimit {
    readonly key: 'actor' | 'token' | 'project' | 'ip'
    readonly max: number
    readonly windowSec: number
}

/** What a policy says about one action. A policy never says "allow": the permission decides that. */
export type GuardrailVerdict =
    | { readonly kind: 'pass' }
    | { readonly kind: 'deny'; readonly reason: string }
    | {
          readonly kind: 'require'
          readonly requirements: readonly GuardrailRequirement[]
      }
    | { readonly kind: 'limit'; readonly limits: readonly GuardrailLimit[] }

export interface GuardrailPolicy {
    readonly id: string
    /** `shadow` computes a verdict and reports it; it never changes the decision (`SEC-082`). */
    readonly mode: 'enforce' | 'shadow'
    /** Absent = the policy always applies. A DFilter over the context record (`DEC-AUTH-21`). */
    readonly when?: DFilter
    readonly verdict: GuardrailVerdict
}

/** Everything a policy may read. `facts` is the scope's own data (environment kind, owner, target metadata). */
export interface GuardrailContext {
    readonly permission: Permission
    readonly risk: Risk
    readonly scope: Scope
    readonly actor: {
        readonly id: string
        readonly principal: string
        readonly credential: string
        readonly aal: number
        readonly stepUpAgeSec?: number
    }
    readonly facts?: Readonly<Record<string, unknown>>
    readonly now: number
}

export interface GuardrailTraceEntry {
    readonly policyId: string
    readonly mode: 'enforce' | 'shadow'
    readonly verdict: GuardrailVerdict
}

export interface GuardrailEvaluation {
    /** Enforced policies only. Shadow verdicts are in `shadow` and never appear here. */
    readonly verdict: GuardrailVerdict
    readonly shadow: readonly GuardrailTraceEntry[]
    /** Every policy that applied, enforced or not, in declaration order — the "why" of a preview. */
    readonly trace: readonly GuardrailTraceEntry[]
}

const KIND_ORDER = ['step-up', 'approval', 'reason', 'cooldown'] as const

const RANK: Readonly<Record<GuardrailVerdict['kind'], number>> = {
    pass: 0,
    limit: 1,
    require: 2,
    deny: 3,
}

/** DFilter evaluates against a flat record; the context is flattened once, with `undefined` dropped. */
function recordOf(context: GuardrailContext): Record<string, unknown> {
    const record: Record<string, unknown> = {
        permission: context.permission,
        risk: context.risk,
        scopeKind: context.scope.kind,
        scopeId: context.scope.id ?? null,
        actorId: context.actor.id,
        principal: context.actor.principal,
        credential: context.actor.credential,
        aal: context.actor.aal,
        stepUpAgeSec: context.actor.stepUpAgeSec ?? null,
        now: context.now,
    }
    for (const [key, value] of Object.entries(context.facts ?? {})) {
        if (value !== undefined) record[key] = value
    }
    return record
}

/**
 * Whether a policy's condition holds.
 *
 * A condition that cannot be evaluated (a depth overrun, a malformed stored row) is treated as APPLYING: skipping an
 * unreadable guardrail is the one answer that turns a bug into a bypass.
 */
function applies(
    policy: GuardrailPolicy,
    record: Record<string, unknown>
): boolean {
    if (policy.when === undefined) return true
    try {
        return matchFilter(record, policy.when)
    } catch {
        return true
    }
}

/** Merge two requirement unions, strictest per kind. Deterministic order so a test can compare the value. */
export function mergeRequirements(
    a: readonly GuardrailRequirement[],
    b: readonly GuardrailRequirement[]
): readonly GuardrailRequirement[] {
    const merged: GuardrailRequirement[] = []
    for (const kind of KIND_ORDER) {
        const left = a.find((requirement) => requirement.kind === kind)
        const right = b.find((requirement) => requirement.kind === kind)
        if (left === undefined) {
            if (right !== undefined) merged.push(right)
            continue
        }
        if (right === undefined) {
            merged.push(left)
            continue
        }
        merged.push(strictest(left, right))
    }
    return merged
}

function strictest(
    left: GuardrailRequirement,
    right: GuardrailRequirement
): GuardrailRequirement {
    if (left.kind === 'step-up' && right.kind === 'step-up') {
        // The smaller window asks for a FRESHER proof; the intersection of methods keeps only what both accept.
        const methods = left.methods.filter((method) =>
            right.methods.includes(method)
        )
        return {
            kind: 'step-up',
            maxAgeSec: Math.min(left.maxAgeSec, right.maxAgeSec),
            methods,
        }
    }
    if (left.kind === 'approval' && right.kind === 'approval') {
        return {
            kind: 'approval',
            count: Math.max(left.count, right.count),
            ttlSec: Math.min(left.ttlSec, right.ttlSec),
            excludeRequester: left.excludeRequester || right.excludeRequester,
        }
    }
    if (left.kind === 'reason' && right.kind === 'reason') {
        return {
            kind: 'reason',
            minLength: Math.max(left.minLength, right.minLength),
        }
    }
    if (left.kind === 'cooldown' && right.kind === 'cooldown') {
        return {
            kind: 'cooldown',
            seconds: Math.max(left.seconds, right.seconds),
        }
    }
    // Same kind, different shape: impossible by construction; keep the left one rather than drop a guardrail.
    return left
}

function mergeLimits(
    a: readonly GuardrailLimit[],
    b: readonly GuardrailLimit[]
): readonly GuardrailLimit[] {
    const byKey = new Map<GuardrailLimit['key'], GuardrailLimit>()
    for (const limit of [...a, ...b]) {
        const current = byKey.get(limit.key)
        byKey.set(
            limit.key,
            current === undefined
                ? limit
                : {
                      key: limit.key,
                      max: Math.min(current.max, limit.max),
                      windowSec: Math.max(current.windowSec, limit.windowSec),
                  }
        )
    }
    return [...byKey.values()]
}

/** The combination law. `[]` is `pass`; a deny anywhere wins; requires and limits union strictly. */
export function combineGuardrailVerdicts(
    verdicts: readonly GuardrailVerdict[]
): GuardrailVerdict {
    const deny = verdicts.find((verdict) => verdict.kind === 'deny')
    if (deny?.kind === 'deny') return deny

    const requires = verdicts.filter(
        (verdict): verdict is Extract<GuardrailVerdict, { kind: 'require' }> =>
            verdict.kind === 'require'
    )
    if (requires.length > 0) {
        return {
            kind: 'require',
            requirements: requires.reduce<readonly GuardrailRequirement[]>(
                (merged, verdict) =>
                    mergeRequirements(merged, verdict.requirements),
                []
            ),
        }
    }

    const limits = verdicts.filter(
        (verdict): verdict is Extract<GuardrailVerdict, { kind: 'limit' }> =>
            verdict.kind === 'limit'
    )
    if (limits.length > 0) {
        return {
            kind: 'limit',
            limits: limits.reduce<readonly GuardrailLimit[]>(
                (merged, verdict) => mergeLimits(merged, verdict.limits),
                []
            ),
        }
    }

    return { kind: 'pass' }
}

/** The strongest verdict's rank, for a caller that only needs "how hard is this action". */
export function guardrailRank(verdict: GuardrailVerdict): number {
    return RANK[verdict.kind]
}

/**
 * Apply the policies to one action.
 *
 * Shadow policies are evaluated and reported in `shadow`, and excluded from `verdict`: that is the whole point of shadow
 * (`SEC-082`), and it is asserted rather than assumed.
 */
export function evaluateGuardrails(
    policies: readonly GuardrailPolicy[],
    context: GuardrailContext
): GuardrailEvaluation {
    const record = recordOf(context)
    const trace: GuardrailTraceEntry[] = []

    for (const policy of policies) {
        if (!applies(policy, record)) continue
        trace.push({
            policyId: policy.id,
            mode: policy.mode,
            verdict: policy.verdict,
        })
    }

    return {
        verdict: combineGuardrailVerdicts(
            trace
                .filter((entry) => entry.mode === 'enforce')
                .map((entry) => entry.verdict)
        ),
        shadow: trace.filter((entry) => entry.mode === 'shadow'),
        trace,
    }
}

/**
 * What would happen if every policy were enforced — the operator's preview before a flip.
 *
 * Same evaluation, shadow promoted. No separate code path, so the preview cannot promise something the engine will not
 * do.
 */
export function previewGuardrails(
    policies: readonly GuardrailPolicy[],
    context: GuardrailContext
): GuardrailEvaluation {
    return evaluateGuardrails(
        policies.map((policy) => ({ ...policy, mode: 'enforce' })),
        context
    )
}

/**
 * One-person installs (`DEC-AUTH-16`): a second approver does not exist, so an approval becomes a fresh passkey, a stated
 * reason and a cooldown. NOT a silent allow — that would make `solo` weaker than `team` on the exact action the policy
 * was written for.
 */
export const SOLO_REASON_MIN_LENGTH = 10
export const SOLO_COOLDOWN_SECONDS = 60

export function degradeApprovalForSolo(
    requirement: GuardrailRequirement
): readonly GuardrailRequirement[] {
    if (requirement.kind !== 'approval') return [requirement]
    return [
        {
            kind: 'step-up',
            maxAgeSec: STEP_UP_WINDOW_SECONDS,
            methods: ['passkey'],
        },
        { kind: 'reason', minLength: SOLO_REASON_MIN_LENGTH },
        { kind: 'cooldown', seconds: SOLO_COOLDOWN_SECONDS },
    ]
}

/** Degrade a computed verdict for a one-person install. */
export function degradeVerdictForSolo(
    verdict: GuardrailVerdict
): GuardrailVerdict {
    if (verdict.kind !== 'require') return verdict
    return {
        kind: 'require',
        requirements: verdict.requirements.flatMap(degradeApprovalForSolo),
    }
}

const CRITICAL_RISKS: readonly Risk[] = ['destructive', 'reveal', 'admin']

/** AAL3 within five minutes for anything that can destroy or disclose (`SEC-070`'s first policy). */
export const requireStepUpForCritical: GuardrailPolicy = {
    id: 'require-step-up-for-critical',
    mode: 'enforce',
    when: { risk: { _in: [...CRITICAL_RISKS] } },
    verdict: {
        kind: 'require',
        requirements: [
            {
                kind: 'step-up',
                maxAgeSec: STEP_UP_WINDOW_SECONDS,
                methods: ['passkey'],
            },
        ],
    },
}

/**
 * A token cannot step up (`AUTH-054`): a credential that cannot prove a person may not perform a critical action, and it
 * may not buy one with an approval it could file itself.
 */
export const tokensNeverDoCritical: GuardrailPolicy = {
    id: 'tokens-never-do-critical',
    mode: 'enforce',
    when: {
        credential: { _neq: 'session' },
        risk: { _in: [...CRITICAL_RISKS] },
    },
    verdict: {
        kind: 'deny',
        reason: 'a token cannot prove a person for a critical action',
    },
}

/** Deploying to production puts unreviewed code in front of users (`SEC-072`). */
export const productionDeployNeedsApproval: GuardrailPolicy = {
    id: 'production-deploy-needs-approval',
    mode: 'enforce',
    when: {
        permission: { _eq: 'deployment:create' },
        environmentKind: { _eq: 'production' },
    },
    verdict: {
        kind: 'require',
        requirements: [
            {
                kind: 'approval',
                count: 1,
                ttlSec: 900,
                excludeRequester: true,
            },
        ],
    },
}

/** Production exec and secret reveal: same second pair of eyes as a production deploy. */
export const productionRevealNeedsApproval: GuardrailPolicy = {
    id: 'production-reveal-needs-approval',
    mode: 'enforce',
    when: {
        permission: { _in: ['container:exec', 'secret:reveal'] },
        environmentKind: { _eq: 'production' },
    },
    verdict: {
        kind: 'require',
        requirements: [
            {
                kind: 'approval',
                count: 1,
                ttlSec: 900,
                excludeRequester: true,
            },
        ],
    },
}

export type GuardrailPresetName = 'solo' | 'team' | 'strict'

/**
 * The shipped presets (`DEC-AUTH-16`).
 *
 * `solo` never demands a second approver (there is nobody to ask) but still demands a passkey and a reason; `team` adds
 * the production approvals; `strict` raises them to two people and drops the ttl to fifteen minutes.
 */
export const GUARDRAIL_PRESETS: Readonly<
    Record<GuardrailPresetName, readonly GuardrailPolicy[]>
> = {
    solo: [requireStepUpForCritical, tokensNeverDoCritical].map((policy) => ({
        ...policy,
        verdict: degradeVerdictForSolo(policy.verdict),
    })),
    team: [
        requireStepUpForCritical,
        tokensNeverDoCritical,
        productionDeployNeedsApproval,
        productionRevealNeedsApproval,
    ],
    strict: [
        requireStepUpForCritical,
        tokensNeverDoCritical,
        {
            ...productionDeployNeedsApproval,
            verdict: {
                kind: 'require',
                requirements: [
                    {
                        kind: 'approval',
                        count: 2,
                        ttlSec: 900,
                        excludeRequester: true,
                    },
                ],
            },
        },
        {
            ...productionRevealNeedsApproval,
            verdict: {
                kind: 'require',
                requirements: [
                    {
                        kind: 'approval',
                        count: 2,
                        ttlSec: 900,
                        excludeRequester: true,
                    },
                ],
            },
        },
    ],
}

/** The conditions a preset policy may read, spelled out for a caller building a context from a decision. */
export type GuardrailFactValue = FilterableScalar | undefined
