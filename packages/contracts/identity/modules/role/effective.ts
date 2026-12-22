import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'
import { route } from '@deployer/orpc-utils/builder'

import { roleGrantConditionKindSchema, roleScopeSchema } from './schema'

/**
 * Effective access, explained (`AUTHZ-031`, `AUTHZ-043`).
 *
 * `grants` is every grant considered: the built-in role pseudo-grant, live role
 * grants (including the parent-project grant inherited by an environment), and
 * direct permission grants. `decisions` is one row per permission the requested
 * scope can hold, so the drawer can answer both "what can this person do" and
 * "why was THIS permission allowed or refused".
 */
export const roleGrantExplanationSchema = z.object({
    id: z.string(),
    source: z.enum(['built-in', 'role', 'direct', 'group']),
    role: z.string().nullable(),
    permissions: z.array(z.string()),
    scope: roleScopeSchema,
    scopeId: z.string().nullable(),
    effect: z.enum(['allow', 'deny']),
    expiresAt: z.string().nullable(),
    notBefore: z.string().nullable(),
    /** A typed condition as the evaluator sees it; null when the grant is unconditional. */
    condition: z
        .object({
            kind: z.enum([
                'owner',
                'environment',
                'time',
                'ip',
                'cidr',
                'ip-range',
                'weekday',
                'unknown',
            ]),
            summary: z.string(),
        })
        .nullable(),
    /** True when the grant applies through the parent project, not a grant at this exact scope. */
    inherited: z.boolean(),
})

export type RoleGrantExplanation = z.infer<typeof roleGrantExplanationSchema>

/**
 * A typed fail-closed refusal: a missing client IP, an unresolved node selector,
 * or a condition that did not hold/could not be evaluated. Additive on explain
 * and simulation responses so callers can name the missing dependency.
 */
export const roleViolationSchema = z.object({
    code: z.enum([
        'client_ip_unavailable',
        'node_selector_unresolved',
        'condition_not_met',
        'unknown_condition',
        'missing_request_fact',
    ]),
    permission: z.string().nullable(),
    grantId: z.string().nullable(),
    dependency: z.string().nullable(),
    detail: z.string(),
})

export type RoleViolation = z.infer<typeof roleViolationSchema>

export const roleEffectiveDecisionSchema = z.object({
    permission: z.string(),
    allowed: z.boolean(),
    reason: z.string(),
    grantId: z.string().nullable(),
    expiresAt: z.string().nullable(),
    /** The condition summaries that were evaluated for this decision. */
    conditions: z.array(z.string()),
    /** Why a condition blocked the decision; null when no condition refused it. */
    conditionRefusal: z
        .enum([
            'missing-request-fact',
            'client_ip_unavailable',
            'unknown-condition',
            'condition-not-met',
        ])
        .nullable(),
    /** Typed fail-closed refusals for this permission; empty when none applied. */
    violations: z.array(roleViolationSchema).default([]),
})

export type RoleEffectiveDecision = z.infer<typeof roleEffectiveDecisionSchema>

/**
 * Access the platform can see but cannot honestly fold into catalog permissions:
 * group grants (resolved by the project service's group ladder), permission
 * strings no catalog declares, and grants naming a role row that no longer
 * exists. These are reported, never dropped — omitting them would make the
 * explanation claim a completeness it does not have.
 */
export const roleUnattributedSchema = z.object({
    source: z.enum(['group', 'undeclared', 'unresolved-role']),
    detail: z.string(),
    permissions: z.array(z.string()),
})

export type RoleUnattributed = z.infer<typeof roleUnattributedSchema>

export type RoleUnattributedSource = RoleUnattributed['source']

export const roleEffectiveExplainSchema = z.object({
    subjectId: z.string(),
    scope: roleScopeSchema,
    scopeId: z.string().nullable(),
    /** The permission the caller asked about, when it asked about one. */
    permission: z.string().nullable(),
    /** The requested permission's decision; null when no permission was named. */
    allowed: z.boolean().nullable(),
    builtIn: z.array(z.string()),
    custom: z.array(z.string()),
    permissions: z.array(z.string()),
    denied: z.array(z.string()),
    sources: z.array(z.string()),
    grants: z.array(roleGrantExplanationSchema),
    decisions: z.array(roleEffectiveDecisionSchema),
    /** Access seen but not attributable to catalog permissions; never omitted (see `roleUnattributedSchema`). */
    unattributed: z.array(roleUnattributedSchema),
    /** Typed fail-closed refusals across every evaluated permission and unresolved grant. */
    violations: z.array(roleViolationSchema).default([]),
})

export type RoleEffectiveExplain = z.infer<typeof roleEffectiveExplainSchema>

export const roleEffectiveExplainContract = route({
    method: 'GET',
    path: '/role-effective/explain',
    summary: 'Explain a subject’s effective access at a scope',
})
    .input((b) =>
        b.query(
            z.object({
                subjectId: z.string().min(1).max(128),
                scope: roleScopeSchema,
                scopeId: z.string().min(1).max(128).optional(),
                permission: z.string().min(3).optional(),
                requestIp: z.string().trim().min(1).max(128).optional(),
                requestEnvironmentKind: z
                    .string()
                    .trim()
                    .min(1)
                    .max(64)
                    .optional(),
            })
        )
    )
    .output(roleEffectiveExplainSchema)
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * One hypothetical change: grant or revoke a role, or direct permissions.
 *
 * Exactly one of `roleId` / `permissions` is set. `expiresAt` is validated by the
 * service (future, at most 365 days for a deny); a `condition` is typed and its
 * `ip`/`environment` forms are refused when the caller supplies no matching
 * explicit request fact (`requestIp` / `requestEnvironmentKind`).
 */
export const roleSimulateBodySchema = z.object({
    subjectId: z.string().min(1).max(128),
    scope: roleScopeSchema,
    scopeId: z.string().min(1).max(128).nullable().default(null),
    requestIp: z.string().trim().min(1).max(128).optional(),
    requestEnvironmentKind: z.string().trim().min(1).max(64).optional(),
    change: z.object({
        kind: z.enum(['grant', 'revoke']),
        roleId: z.uuid().nullable().default(null),
        permissions: z.array(z.string().min(3)).max(200).default([]),
        effect: z.enum(['allow', 'deny']).default('allow'),
        expiresAt: z.iso.datetime().nullable().default(null),
        condition: z
            .object({
                kind: roleGrantConditionKindSchema,
                params: z.record(z.string(), z.unknown()).default({}),
            })
            .nullable()
            .default(null),
    }),
})

export type RoleSimulateBody = z.infer<typeof roleSimulateBodySchema>

export const roleSimulationSchema = z.object({
    subjectId: z.string(),
    scope: roleScopeSchema,
    scopeId: z.string().nullable(),
    /** A preview never writes; the literal is the contract's promise. */
    applied: z.literal(false),
    before: z.array(z.string()),
    after: z.array(z.string()),
    added: z.array(z.string()),
    removed: z.array(z.string()),
    denied: z.array(z.string()),
    decisions: z.array(roleEffectiveDecisionSchema),
    /** Access seen in the post-change state that cannot be folded into catalog permissions. */
    unattributed: z.array(roleUnattributedSchema),
    /** Typed fail-closed refusals in the post-change state. */
    violations: z.array(roleViolationSchema).default([]),
})

export type RoleSimulation = z.infer<typeof roleSimulationSchema>

export const roleEffectiveSimulateContract = route({
    method: 'POST',
    path: '/role-effective/simulate',
    summary: 'Preview a hypothetical grant or revoke (read-only)',
})
    .input((b) => b.body(roleSimulateBodySchema))
    .output(roleSimulationSchema)
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
