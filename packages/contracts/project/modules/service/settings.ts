import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { jsonSchema, type ChangeSeverity } from '@deployer/capabilities'
import {
    PROMOTION_ROLE_VALUES,
    PROMOTION_TARGET_KINDS,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Service settings (`20-service-settings-model.md`, `24-extensibility-program.md` S2.5).
 *
 * The read model returns every declared key with where its value came from; the write takes
 * `{ set, unset }` and refuses a stale etag. `patch` is the only writer, so a legacy update cannot
 * bypass validation.
 */

const layerSchema = z.enum([
    'default',
    'project',
    'group',
    'service',
    'environment',
])

export const serviceSettingViewSchema = z.object({
    key: z.string(),
    /** False when the field does not apply to this service's profile. */
    visible: z.boolean(),
    disabledReason: z.string().optional(),
    set: z.boolean(),
    /** Omitted for a secret: presence only, never the value. */
    value: jsonSchema.optional(),
    secret: z.boolean(),
    source: layerSchema.nullable(),
    /** The concrete level: a group's name, "This service", the environment kind. */
    sourceLabel: z.string().optional(),
    sourceLevelId: z.string().optional(),
    locked: z.boolean(),
    lockedBy: layerSchema.optional(),
})

export const serviceSettingsIssueSchema = z.object({
    key: z.string(),
    code: z.enum([
        'unknown-key',
        'wrong-scope',
        'not-allowed',
        'out-of-range',
        'enforced',
        'merge-removes-enforced',
    ]),
    message: z.string(),
})

export const servicePromotionPolicyViewSchema = z.object({
    enabled: z.boolean(),
    allowedRoles: z.array(z.enum(PROMOTION_ROLE_VALUES)),
    targetKinds: z.array(z.enum(PROMOTION_TARGET_KINDS)),
    /** The caller's project role, or null when the caller has none on this project. */
    viewerRole: z.enum(PROMOTION_ROLE_VALUES).nullable(),
    canPromote: z.boolean(),
    /** Why `canPromote` is false; absent when the caller may promote. */
    disabledReason: z.string().optional(),
})

export type ServicePromotionPolicyView = z.output<
    typeof servicePromotionPolicyViewSchema
>

export const serviceSettingsViewSchema = z.object({
    values: z.array(serviceSettingViewSchema),
    issues: z.array(serviceSettingsIssueSchema),
    /** Optimistic concurrency: send it back on patch; a mismatch is a conflict. */
    etag: z.string(),
    /**
     * The promotion gate as the server resolves it. Optional only for back-compat: the
     * service always returns it.
     */
    promotion: servicePromotionPolicyViewSchema.optional(),
})

export type ServiceSettingsView = z.output<typeof serviceSettingsViewSchema>

export const serviceSettingsExplainSchema = z.object({
    key: z.string(),
    value: jsonSchema.optional(),
    source: layerSchema.nullable(),
    steps: z.array(
        z.object({
            layer: layerSchema,
            /** `skip-hidden` and `skip-scope` explain why a layer did not apply. */
            action: z.enum([
                'default',
                'set',
                'merge',
                'skip-hidden',
                'skip-locked',
                'skip-scope',
            ]),
            value: jsonSchema.optional(),
            why: z.string(),
        })
    ),
})

export type ServiceSettingsExplain = z.output<
    typeof serviceSettingsExplainSchema
>

export const serviceSettingsImpactSchema = z.object({
    items: z.array(
        z.object({
            severity: z.enum([
                'noop',
                'scale',
                'rollout',
                'recreate',
                'route',
                'release',
                'approval',
                'destructive',
            ]),
            path: z.string(),
            artifact: z.string(),
            explanation: z.string(),
            confirmation: z.boolean().optional(),
            destructive: z.boolean().optional(),
        })
    ),
    blocked: z.array(
        z.object({
            path: z.string(),
            code: z.enum([
                'refused',
                'no-consumer',
                'invalid',
                'capability',
                'enforced',
                'conflict',
            ]),
            message: z.string(),
            fix: z.string().optional(),
        })
    ),
    confirmations: z.array(z.string()),
    notices: z.array(z.string()),
    readyToSave: z.boolean(),
    impactHash: z.string(),
    truncated: z.boolean(),
})

export type ServiceSettingsImpact = z.output<typeof serviceSettingsImpactSchema>

const settingsOps = standard.zod(serviceSettingsViewSchema, 'serviceSettings')

export const serviceSettingsReadContract = settingsOps
    .read({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Read a service settings with provenance')
    .input((b) =>
        b
            .params((p) => p`/${p('serviceId', z.uuid())}/settings`)
            .query(z.object({ environmentKind: z.string().optional() }))
    )
    .output(serviceSettingsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceSettingsPatchContract = settingsOps
    .patch({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Change service settings (set/unset, validated, etag-guarded)')
    .input((b) =>
        b
            .params((p) => p`/${p('serviceId', z.uuid())}/settings`)
            .body(
                z.object({
                    set: z.record(z.string(), jsonSchema).default({}),
                    unset: z.array(z.string()).default([]),
                    environmentKind: z.string().optional(),
                    expectedEtag: z.string().optional(),
                })
            )
    )
    .output(serviceSettingsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceSettingsExplainContract = settingsOps
    .read({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Explain why a setting has its value')
    .input((b) =>
        b
            .params((p) => p`/${p('serviceId', z.uuid())}/settings/explain`)
            .query(
                z.object({
                    key: z.string().min(1),
                    environmentKind: z.string().optional(),
                })
            )
    )
    .output(serviceSettingsExplainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const settingsImpactOps = standard.zod(
    serviceSettingsImpactSchema,
    'serviceSettingsImpact'
)

export const serviceSettingsImpactContract = settingsImpactOps
    .create()
    .summary('Predict what a settings change will do, before saving')
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/settings/impact`)
            .body(
                z.object({
                    set: z.record(z.string(), jsonSchema).default({}),
                    unset: z.array(z.string()).default([]),
                    environmentKind: z.string().optional(),
                })
            )
    )
    .output(serviceSettingsImpactSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The settings surface of one service. */
export const serviceSettingsContract = oc.router({
    read: serviceSettingsReadContract,
    patch: serviceSettingsPatchContract,
    explain: serviceSettingsExplainContract,
    impact: serviceSettingsImpactContract,
})

/** Reserved for the impact sheet; the procedure lands with S5. */
export type ServiceSettingsSeverity = ChangeSeverity
