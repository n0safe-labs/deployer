import { Effect } from 'effect'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { requestAuditMetadata } from './platform-audit.metadata'
import {
    PlatformAuditService,
    type PlatformAuditServiceShape,
} from './platform-audit.service'

import type { PlatformAuditRepository } from '../repositories/platform-audit.repository'

type AuditRequirements =
    PlatformAuditService | PlatformAuditRepository | DatabasePort

export type ServiceVariableChange = {
    readonly kind: 'create' | 'update' | 'rotate' | 'delete'
    readonly serviceId: string
    readonly variableId?: string | null
    /** The variable's NAME. A value is never part of this input. */
    readonly key?: string | null
    readonly method: 'POST' | 'PATCH' | 'DELETE'
    readonly path: string
    readonly actorUserId: string
    readonly actorLabel: string
}

/**
 * Record one environment-variable change, with the KEY only.
 *
 * The central interceptor cannot read the request body, and reading it there would consume the
 * stream the handler needs. This helper is called by the controller AFTER the write succeeds with
 * the key the validated input carried. On delete the key is not known from the request (only the
 * variable id is), so the row names the id and an empty `changedKeys`; that gap is preferable to
 * fetching the value to discover the key.
 */
export function recordServiceVariableChange(
    input: ServiceVariableChange
): Effect.Effect<void, never, AuditRequirements> {
    return Effect.gen(function* () {
        const audit = yield* PlatformAuditService
        const key =
            input.key === undefined || input.key === null || input.key === ''
                ? null
                : input.key.slice(0, 256)
        const verb =
            input.kind === 'create'
                ? 'Added'
                : input.kind === 'rotate'
                  ? 'Rotated'
                  : input.kind === 'update'
                    ? 'Changed'
                    : 'Removed'
        const subject =
            key === null
                ? 'an environment variable'
                : `environment variable ${key}`
        yield* audit.recordQuietly({
            actorUserId: input.actorUserId,
            actorLabel: input.actorLabel,
            action: `service.variable.${input.kind}`,
            resourceType: 'environment_variable',
            resourceId: input.variableId ?? null,
            serviceId: input.serviceId,
            summary: `${verb} ${subject} of a service`,
            metadata: requestAuditMetadata(
                input.method,
                input.path,
                200,
                key === null ? undefined : [key]
            ),
        })
    })
}

const PROMOTION_SETTING_PREFIX = 'promotion.'

/** The audit summary names the keys; it is not a dump of the setting values. */
const PROMOTION_AUDIT_KEY_CAP = 16

type PromotionPolicyAuditFacts = {
    readonly changedKeys: readonly string[]
    readonly summary: string
}

/**
 * The facts an audit row can safely carry about a settings patch: which promotion keys changed,
 * never their values. Returns null when the patch does not touch `promotion.*` at all, so the
 * caller records nothing for an unrelated settings write.
 */
export function promotionPolicyAuditFacts(
    set: Readonly<Record<string, unknown>>,
    unset: readonly string[]
): PromotionPolicyAuditFacts | null {
    const promotionKeys = [...Object.keys(set), ...unset].filter((key) =>
        key.startsWith(PROMOTION_SETTING_PREFIX)
    )
    if (promotionKeys.length === 0) {
        return null
    }
    const changedKeys = [...new Set(promotionKeys)]
        .sort()
        .slice(0, PROMOTION_AUDIT_KEY_CAP)
    const enabled = set[`${PROMOTION_SETTING_PREFIX}enabled`]
    const summary =
        enabled === true
            ? 'Enabled promotion for a service'
            : enabled === false
              ? 'Disabled promotion for a service'
              : 'Changed the promotion policy of a service'
    return { changedKeys, summary }
}

export type PromotionPolicyChange = {
    readonly serviceId: string
    readonly actorUserId: string
    readonly actorLabel: string
    readonly set: Readonly<Record<string, unknown>>
    readonly unset: readonly string[]
    readonly path: string
}

/**
 * Record a promotion-policy settings change as its own event.
 *
 * `PATCH /services/{serviceId}/settings` is also recorded by the central interceptor as a generic
 * `service.settings.update`, but that row cannot see the body and so cannot name the policy keys.
 * This helper is the additional, specific row: the generic one stays, and this one carries the
 * promotion keys (never their values). An unrelated settings write records nothing here.
 */
export function recordPromotionPolicyChange(
    input: PromotionPolicyChange
): Effect.Effect<void, never, AuditRequirements> {
    return Effect.gen(function* () {
        const facts = promotionPolicyAuditFacts(input.set, input.unset)
        if (facts === null) return
        const audit: PlatformAuditServiceShape = yield* PlatformAuditService
        yield* audit.recordQuietly({
            actorUserId: input.actorUserId,
            actorLabel: input.actorLabel,
            action: 'service.promotion.policy.update',
            resourceType: 'service',
            serviceId: input.serviceId,
            summary: facts.summary,
            metadata: requestAuditMetadata(
                'PATCH',
                input.path,
                200,
                facts.changedKeys
            ),
        })
    })
}

export type GroupPromotionPolicyChange = {
    readonly groupId: string
    readonly actorUserId: string
    readonly actorLabel: string
    readonly set: Readonly<Record<string, unknown>>
    readonly unset: readonly string[]
    readonly path: string
}

/**
 * Record a promotion-policy change made on a GROUP default as its own event.
 *
 * Same gap as the service path: the central interceptor writes the generic group row but cannot
 * see the request body. This additional row names `promotion.*` keys only (never their values)
 * and puts the group id in `resourceId`, which is how group events identify their subject.
 */
export function recordGroupPromotionPolicyChange(
    input: GroupPromotionPolicyChange
): Effect.Effect<void, never, AuditRequirements> {
    return Effect.gen(function* () {
        const facts = promotionPolicyAuditFacts(input.set, input.unset)
        if (facts === null) return
        const audit: PlatformAuditServiceShape = yield* PlatformAuditService
        yield* audit.recordQuietly({
            actorUserId: input.actorUserId,
            actorLabel: input.actorLabel,
            action: 'group.promotion.policy.update',
            resourceType: 'group',
            resourceId: input.groupId,
            summary: facts.summary,
            metadata: requestAuditMetadata(
                'PATCH',
                input.path,
                200,
                facts.changedKeys
            ),
        })
    })
}

export type DeployTriggerEvent = {
    readonly serviceId: string
    readonly releaseId: string | null
    readonly actorUserId: string
    readonly actorLabel: string
    readonly path: string
}

/**
 * Record a release trigger with the SERVICE it targeted. The service id exists only in the
 * validated body of `POST /releases`, which the central interceptor never sees; the controller
 * records this path explicitly and the interceptor skips it.
 */
export function recordDeployTrigger(
    input: DeployTriggerEvent
): Effect.Effect<void, never, AuditRequirements> {
    return Effect.gen(function* () {
        const audit: PlatformAuditServiceShape = yield* PlatformAuditService
        yield* audit.recordQuietly({
            actorUserId: input.actorUserId,
            actorLabel: input.actorLabel,
            action: 'deploy.trigger',
            resourceType: 'deployment',
            resourceId: input.releaseId,
            serviceId: input.serviceId,
            summary: 'Triggered a release of a service',
            metadata: requestAuditMetadata('POST', input.path, 200),
        })
    })
}

/**
 * Record one compliance/DSAR semantic event (`B07`).
 *
 * `ComplianceService` owns the decision and passes a narrow, fully formed record
 * through `AuditRecorderPort`; this helper is the port's implementation, so the
 * four actions (`evidence-bundle-generated`, `dsar-exported`,
 * `dsar-erasure-refused`, `dsar-erasure-completed`) share the same quiet writer
 * and the same `PlatformAuditRepository`/`DatabasePort` binding as every other
 * explicit recorder.
 */
export function recordComplianceAuditEvent(input: {
    readonly actorUserId?: string | null
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly summary: string
    readonly metadata?:
        | {
              readonly method?: string
              readonly path?: string
              readonly status?: number
              readonly changedKeys?: readonly string[]
          }
        | undefined
}): Effect.Effect<void, never, AuditRequirements> {
    return Effect.gen(function* () {
        const audit = yield* PlatformAuditService
        yield* audit.recordQuietly({
            actorUserId: input.actorUserId ?? null,
            actorLabel: input.actorLabel,
            action: input.action,
            resourceType: input.resourceType,
            resourceId: input.resourceId ?? null,
            summary: input.summary,
            metadata: input.metadata,
        })
    })
}
