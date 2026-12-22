import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { access } from '@deployer/auth/authz/meta'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const guardrailModeSchema = z.enum(['off', 'shadow', 'enforce'])
export type GuardrailMode = z.output<typeof guardrailModeSchema>

export const guardrailEffectSchema = z.enum(['deny', 'require', 'limit'])
export type GuardrailEffect = z.output<typeof guardrailEffectSchema>

export const guardrailStepUpMethodSchema = z.enum(['passkey', 'totp'])

export const guardrailRequirementSchema = z.discriminatedUnion('kind', [
    z
        .object({
            kind: z.literal('step-up'),
            maxAgeSec: z.number().int().min(1).max(86_400),
            methods: z.array(guardrailStepUpMethodSchema).min(1).max(2),
        })
        .strict(),
    z
        .object({
            kind: z.literal('approval'),
            count: z.number().int().min(1).max(10),
            ttlSec: z.number().int().min(1).max(86_400),
            excludeRequester: z.boolean(),
        })
        .strict(),
    z
        .object({
            kind: z.literal('reason'),
            minLength: z.number().int().min(1).max(2_000),
        })
        .strict(),
    z
        .object({
            kind: z.literal('cooldown'),
            seconds: z.number().int().min(1).max(86_400),
        })
        .strict(),
])
export type GuardrailRequirement = z.output<typeof guardrailRequirementSchema>

export const guardrailLimitSchema = z
    .object({
        key: z.enum(['actor', 'token', 'project', 'ip']),
        max: z.number().int().min(1).max(1_000_000),
        windowSec: z.number().int().min(1).max(2_592_000),
    })
    .strict()
export type GuardrailLimit = z.output<typeof guardrailLimitSchema>

export const guardrailMatchSchema = z
    .object({
        permission: z
            .union([
                z.string().trim().min(1).max(128),
                z.array(z.string().trim().min(1).max(128)).min(1).max(100),
            ])
            .optional(),
        risk: z
            .union([
                z.enum(['read', 'write', 'destructive', 'reveal', 'admin']),
                z
                    .array(
                        z.enum([
                            'read',
                            'write',
                            'destructive',
                            'reveal',
                            'admin',
                        ])
                    )
                    .min(1)
                    .max(5),
            ])
            .optional(),
        scopeKind: z
            .union([
                z.enum([
                    'platform',
                    'project',
                    'group',
                    'environment',
                    'service',
                    'node',
                ]),
                z
                    .array(
                        z.enum([
                            'platform',
                            'project',
                            'group',
                            'environment',
                            'service',
                            'node',
                        ])
                    )
                    .min(1)
                    .max(6),
            ])
            .optional(),
        credential: z
            .union([
                z.string().trim().min(1).max(64),
                z.array(z.string().trim().min(1).max(64)).min(1).max(8),
            ])
            .optional(),
        principal: z
            .union([
                z.string().trim().min(1).max(64),
                z.array(z.string().trim().min(1).max(64)).min(1).max(8),
            ])
            .optional(),
        environmentKind: z
            .union([
                z.string().trim().min(1).max(64),
                z.array(z.string().trim().min(1).max(64)).min(1).max(8),
            ])
            .optional(),
    })
    .strict()
export type GuardrailMatch = z.output<typeof guardrailMatchSchema>

const guardrailConditionSchema = z.record(z.string(), z.unknown())

export const guardrailStoredRequirementsSchema = z.union([
    z.object({ reason: z.string() }),
    z.object({ requirements: z.array(guardrailRequirementSchema) }),
])
export type GuardrailStoredRequirements = z.output<
    typeof guardrailStoredRequirementsSchema
>

export const guardrailPolicySchema = z.object({
    id: z.string(),
    mode: guardrailModeSchema,
    effect: guardrailEffectSchema,
    priority: z.number().int(),
    match: guardrailMatchSchema,
    condition: guardrailConditionSchema.nullable(),
    requirements: z.array(guardrailRequirementSchema).nullable(),
    limit: guardrailLimitSchema.nullable(),
    reason: z.string().nullable(),
    builtin: z.boolean(),
    enabled: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type GuardrailPolicyView = z.output<typeof guardrailPolicySchema>

const createBase = {
    mode: guardrailModeSchema,
    priority: z.coerce.number().int().min(0).max(10_000).default(100),
    match: guardrailMatchSchema,
    condition: guardrailConditionSchema.nullable().optional(),
    enabled: z.boolean().default(true),
}

/** Create body, discriminated by effect so deny carries a reason and require/limit carry their own shape. */
export const guardrailPolicyCreateSchema = z.discriminatedUnion('effect', [
    z
        .object({
            ...createBase,
            effect: z.literal('deny'),
            reason: z.string().trim().min(1).max(500),
        })
        .strict(),
    z
        .object({
            ...createBase,
            effect: z.literal('require'),
            requirements: z.array(guardrailRequirementSchema).min(1).max(8),
        })
        .strict(),
    z
        .object({
            ...createBase,
            effect: z.literal('limit'),
            limit: guardrailLimitSchema,
        })
        .strict(),
])
export type GuardrailPolicyCreate = z.output<typeof guardrailPolicyCreateSchema>

/** Patch body: no defaults, so an absent field stays absent all the way to the repository. */
export const guardrailPolicyPatchSchema = z
    .object({
        mode: guardrailModeSchema.optional(),
        effect: guardrailEffectSchema.optional(),
        priority: z.coerce.number().int().min(0).max(10_000).optional(),
        match: guardrailMatchSchema.optional(),
        condition: guardrailConditionSchema.nullable().optional(),
        enabled: z.boolean().optional(),
        reason: z.string().trim().min(1).max(500).optional(),
        requirements: z
            .array(guardrailRequirementSchema)
            .min(1)
            .max(8)
            .optional(),
        limit: guardrailLimitSchema.optional(),
    })
    .strict()
export type GuardrailPolicyPatch = z.output<typeof guardrailPolicyPatchSchema>

export const guardrailScopeSchema = z
    .object({
        kind: z.enum([
            'platform',
            'project',
            'group',
            'environment',
            'service',
            'node',
        ]),
        id: z.string().trim().min(1).max(128).nullable().optional(),
    })
    .strict()
export type GuardrailScope = z.output<typeof guardrailScopeSchema>

export const guardrailRiskSchema = z.enum([
    'read',
    'write',
    'destructive',
    'reveal',
    'admin',
])

/** Request-path evaluation input. The actor is never accepted here: it comes from `CurrentActor`. */
export const guardrailEvaluationInputSchema = z
    .object({
        permission: z.string().trim().min(3).max(128),
        scope: guardrailScopeSchema.default({ kind: 'platform' }),
        risk: guardrailRiskSchema.optional(),
        facts: z.record(z.string(), z.unknown()).optional(),
        actionType: z.string().trim().min(1).max(128).optional(),
        actionId: z.string().trim().min(1).max(512).optional(),
        resourceHash: z.string().trim().min(1).max(256).optional(),
    })
    .strict()
export type GuardrailEvaluationInput = z.output<
    typeof guardrailEvaluationInputSchema
>

export const guardrailVerdictSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('pass') }),
    z.object({ kind: z.literal('deny'), reason: z.string() }),
    z.object({
        kind: z.literal('require'),
        requirements: z.array(guardrailRequirementSchema),
    }),
    z.object({
        kind: z.literal('limit'),
        limits: z.array(guardrailLimitSchema),
    }),
])
export type GuardrailVerdictView = z.output<typeof guardrailVerdictSchema>

export const guardrailTraceEntrySchema = z.object({
    policyId: z.string(),
    mode: z.enum(['enforce', 'shadow']),
    verdict: guardrailVerdictSchema,
})
export type GuardrailTraceEntryView = z.output<typeof guardrailTraceEntrySchema>

export const guardrailEvaluationSchema = z.object({
    verdict: guardrailVerdictSchema,
    shadow: z.array(guardrailTraceEntrySchema),
    trace: z.array(guardrailTraceEntrySchema),
})
export type GuardrailEvaluationView = z.output<typeof guardrailEvaluationSchema>

export const guardrailGrantSchema = z.object({
    allowed: z.boolean(),
    code: z.string().nullable(),
    reason: z.string(),
})
export type GuardrailGrantView = z.output<typeof guardrailGrantSchema>

export const guardrailApprovalSchema = z.object({
    required: z.boolean(),
    requirement: guardrailRequirementSchema.nullable(),
})
export type GuardrailApprovalView = z.output<typeof guardrailApprovalSchema>

export const guardrailActionDecisionSchema = z.object({
    allowed: z.boolean(),
    decision: z.enum(['allow', 'deny']),
    wouldStatus: z.number().int(),
    mode: z.enum(['shadow', 'enforce']),
    enforced: z.boolean(),
    reason: z.string(),
    verdict: guardrailVerdictSchema,
    guardrail: guardrailEvaluationSchema,
    approval: guardrailApprovalSchema,
    grant: guardrailGrantSchema,
    preview: z.boolean(),
})
export type GuardrailActionDecision = z.output<
    typeof guardrailActionDecisionSchema
>

export const guardrailBundlePolicySchema = z.object({
    id: z.string(),
    mode: guardrailModeSchema,
    effect: guardrailEffectSchema,
    priority: z.number().int(),
    match: guardrailMatchSchema,
    condition: guardrailConditionSchema.nullable(),
    requirements: guardrailStoredRequirementsSchema.nullable(),
    limit: guardrailLimitSchema.nullable(),
    enabled: z.boolean(),
})
export type GuardrailBundlePolicy = z.output<typeof guardrailBundlePolicySchema>

export const guardrailSignedBundleSchema = z.object({
    version: z.literal(1),
    issuedAt: z.string().datetime(),
    policies: z.array(guardrailBundlePolicySchema),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    signature: z.string().regex(/^[a-f0-9]{64}$/),
})
export type GuardrailSignedBundle = z.output<typeof guardrailSignedBundleSchema>

export const guardrailBundleVerificationSchema = z.object({
    valid: z.boolean(),
    digest: z.string().nullable(),
    reason: z.string().nullable(),
})
export type GuardrailBundleVerification = z.output<
    typeof guardrailBundleVerificationSchema
>

export const guardrailDecisionLogRowSchema = z.object({
    id: z.number().int().nonnegative(),
    at: z.string(),
    actorKind: z.string(),
    actorId: z.string(),
    actorRole: z.string().nullable(),
    permission: z.string(),
    resource: z.string(),
    action: z.string(),
    scopeKind: z.string(),
    scopeId: z.string().nullable(),
    decision: z.enum(['allow', 'deny']),
    mode: z.enum(['shadow', 'enforce']),
    enforced: z.boolean(),
    wouldStatus: z.number().int(),
    reason: z.string(),
    undeclared: z.boolean(),
    correlationId: z.string().nullable(),
})
export type GuardrailDecisionLogRow = z.output<
    typeof guardrailDecisionLogRowSchema
>

export const guardrailDecisionLogPageSchema = z.object({
    items: z.array(guardrailDecisionLogRowSchema),
    bounded: z.number().int().positive(),
})
export type GuardrailDecisionLogPage = z.output<
    typeof guardrailDecisionLogPageSchema
>

const policyOps = standard.zod(guardrailPolicySchema, 'guardrailPolicy')
const paramsSchema = z.object({ id: z.string().min(1).max(128) })

export const guardrailPolicyListContract = policyOps
    .list()
    .path('/authz/policies')
    .input((b) =>
        b.query(
            z.object({
                includeDisabled: z.coerce.boolean().default(false),
            })
        )
    )
    .output(z.object({ data: z.array(guardrailPolicySchema) }))
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const guardrailPolicyGetContract = policyOps
    .read()
    .path('/authz/policies/{id}')
    .input((b) => b.params(paramsSchema))
    .output(guardrailPolicySchema)
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const guardrailPolicyCreateContract = policyOps
    .create()
    .path('/authz/policies')
    .input((b) => b.body(guardrailPolicyCreateSchema))
    .output(guardrailPolicySchema)
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const guardrailPolicyUpdateContract = policyOps
    .patch()
    .path('/authz/policies/{id}')
    .input((b) => b.params(paramsSchema).body(guardrailPolicyPatchSchema))
    .output(guardrailPolicySchema)
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const guardrailPolicyDeleteContract = policyOps
    .delete()
    .path('/authz/policies/{id}')
    .input((b) => b.params(paramsSchema))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const guardrailEvaluateContract = policyOps
    .create()
    .path('/authz/guardrails/evaluate')
    .input((b) => b.body(guardrailEvaluationInputSchema))
    .output(guardrailActionDecisionSchema)
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            self: true,
            reason: 'the guardrail evaluates the signed-in actor and never accepts a caller-supplied actor id',
        })
    )
    .build()

export const guardrailExplainContract = policyOps
    .create()
    .path('/authz/guardrails/explain')
    .input((b) => b.body(guardrailEvaluationInputSchema))
    .output(guardrailActionDecisionSchema)
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const bundleOps = standard.zod(
    guardrailSignedBundleSchema,
    'guardrailSignedPolicyBundle'
)

/** The signed policy bundle a node/peer verifies before enforcing policy locally. */
export const guardrailPolicyBundleContract = bundleOps
    .read()
    .path('/authz/policies/bundle')
    .input(z.object({}))
    .output(guardrailSignedBundleSchema)
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Verify a signed bundle against the platform secret; tampering answers `valid: false`. */
export const guardrailPolicyBundleVerifyContract = bundleOps
    .create()
    .path('/authz/policies/bundle/verify')
    .input((b) => b.body(guardrailSignedBundleSchema))
    .output(guardrailBundleVerificationSchema)
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const decisionOps = standard.zod(
    guardrailDecisionLogRowSchema,
    'guardrailDecision'
)

export const guardrailDecisionLogContract = decisionOps
    .list()
    .path('/authz/decisions')
    .input((b) =>
        b.query(
            z.object({
                limit: z.coerce.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(guardrailDecisionLogPageSchema)
    .tags('Guardrails')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const guardrailContract = oc.router({
    listPolicies: guardrailPolicyListContract,
    // Static bundle paths are registered before `/authz/policies/{id}` so `bundle` is never read as an id.
    signedPolicyBundle: guardrailPolicyBundleContract,
    verifyPolicyBundle: guardrailPolicyBundleVerifyContract,
    getPolicy: guardrailPolicyGetContract,
    createPolicy: guardrailPolicyCreateContract,
    updatePolicy: guardrailPolicyUpdateContract,
    deletePolicy: guardrailPolicyDeleteContract,
    evaluate: guardrailEvaluateContract,
    explain: guardrailExplainContract,
    decisionLog: guardrailDecisionLogContract,
})

export type GuardrailContract = typeof guardrailContract
