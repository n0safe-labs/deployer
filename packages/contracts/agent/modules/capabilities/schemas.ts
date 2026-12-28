import z from 'zod/v4'

export type JsonValue =
    | string
    | number
    | boolean
    | null
    | readonly JsonValue[]
    | { readonly [key: string]: JsonValue }

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
    z.union([
        z.string(),
        z.number(),
        z.boolean(),
        z.null(),
        z.array(jsonValueSchema),
        z.record(z.string(), jsonValueSchema),
    ])
)

export const jsonObjectSchema = z.record(z.string(), jsonValueSchema)

export const capabilityDomainSchema = z.enum([
    'project',
    'service',
    'deployment',
    'fleet',
    'platform',
    'identity',
    'database',
    'observability',
    'workflow',
])

export type CapabilityDomain = z.infer<typeof capabilityDomainSchema>

export const capabilityCategorySchema = z.enum([
    'inspection',
    'diagnosis',
    'planning',
    'mutation',
    'workflow',
])

export type CapabilityCategory = z.infer<typeof capabilityCategorySchema>

export const capabilityRiskSchema = z.enum(['read', 'write', 'destructive'])

export type CapabilityRisk = z.infer<typeof capabilityRiskSchema>

export const capabilityScopeSchema = z.enum([
    'platform',
    'project',
    'service',
    'environment',
])

export type CapabilityScope = z.infer<typeof capabilityScopeSchema>

/**
 * The public description of one allowlisted capability.
 *
 * The input/output schemas are JSON Schema documents converted from the
 * capability's real Zod schema by the Agent API, so a model can inspect exactly
 * what it may send before invoking it.
 */
export const capabilityDefinitionSchema = z.object({
    id: z
        .string()
        .min(3)
        .max(128)
        .describe('Stable capability identifier, e.g. deployments.trigger'),
    name: z.string().min(1).max(200).describe('Human-readable capability name'),
    description: z
        .string()
        .min(1)
        .max(4000)
        .describe('Detailed description written for an LLM agent'),
    domain: capabilityDomainSchema.describe('Owning domain of the capability'),
    category: capabilityCategorySchema.describe(
        'Capability category: inspection, diagnosis, planning, mutation or workflow'
    ),
    keywords: z
        .array(z.string().min(1).max(64))
        .max(30)
        .describe('Search keywords associated with the capability'),
    inputSchema: jsonObjectSchema.describe(
        'JSON Schema for the capability arguments'
    ),
    outputSchema: jsonObjectSchema
        .nullable()
        .describe('JSON Schema for the structured result when available'),
    requiredPermissions: z
        .array(z.string().min(1))
        .describe('Permissions the caller must hold for this capability'),
    scope: capabilityScopeSchema.describe(
        'Primary authorization scope used by the agent boundary'
    ),
    risk: capabilityRiskSchema.describe(
        'Risk classification: read, write or destructive'
    ),
    sideEffects: z
        .string()
        .min(1)
        .max(2000)
        .describe('What the capability changes, or "None" for read-only capabilities'),
    constraints: z
        .array(z.string().min(1).max(1000))
        .max(30)
        .describe('Execution constraints and policy notes'),
    requiresConfirmation: z
        .boolean()
        .describe(
            'True when invocation is two-phase: a plan first, then approve with the matching planHash'
        ),
    confirmationTtlSeconds: z
        .number()
        .int()
        .positive()
        .nullable()
        .describe('How long a confirmation plan remains valid, when confirmation is required'),
})

export type CapabilityDefinition = z.infer<typeof capabilityDefinitionSchema>

export const capabilitySummarySchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    domain: capabilityDomainSchema,
    category: capabilityCategorySchema,
    risk: capabilityRiskSchema,
    requiresConfirmation: z.boolean(),
})

export type CapabilitySummary = z.infer<typeof capabilitySummarySchema>

export const capabilitySearchInputSchema = z.object({
    query: z
        .string()
        .trim()
        .max(200)
        .optional()
        .describe(
            'Free-text search across capability names, descriptions, keywords and identifiers'
        ),
    domain: capabilityDomainSchema
        .optional()
        .describe('Only return capabilities in this domain'),
    category: capabilityCategorySchema
        .optional()
        .describe('Only return capabilities in this category'),
    keywords: z
        .array(z.string().trim().min(1).max(64))
        .max(20)
        .optional()
        .describe('Only return capabilities matching all listed keywords'),
    limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(20)
        .describe('Maximum number of results (1-50, default 20)'),
})

export type CapabilitySearchInput = z.infer<
    typeof capabilitySearchInputSchema
>

export const capabilitySearchOutputSchema = z.object({
    items: z.array(capabilitySummarySchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
})

export type CapabilitySearchOutput = z.infer<
    typeof capabilitySearchOutputSchema
>

export const capabilityDescribeInputSchema = z.object({
    capabilityId: z
        .string()
        .min(3)
        .max(128)
        .describe('Stable capability identifier returned by capabilities.search'),
})

export type CapabilityDescribeInput = z.infer<
    typeof capabilityDescribeInputSchema
>

export const capabilityDescribeOutputSchema = z.object({
    capability: capabilityDefinitionSchema,
})

export type CapabilityDescribeOutput = z.infer<
    typeof capabilityDescribeOutputSchema
>

export const capabilityInvokeInputSchema = z.object({
    capabilityId: z
        .string()
        .min(3)
        .max(128)
        .describe('Stable capability identifier returned by capabilities.search'),
    arguments: z
        .record(z.string(), jsonValueSchema)
        .default({})
        .describe('Arguments validated against the capability input schema'),
    approve: z
        .boolean()
        .optional()
        .describe(
            'Set true only to execute a previously returned plan, together with its planHash'
        ),
    planHash: z
        .string()
        .min(16)
        .max(128)
        .optional()
        .describe(
            'The planHash returned by the planning call; required when approve is true'
        ),
})

export type CapabilityInvokeInput = z.infer<typeof capabilityInvokeInputSchema>

export const capabilityInvokeCompletedSchema = z.object({
    status: z.literal('completed'),
    capabilityId: z.string(),
    result: jsonObjectSchema,
    auditId: z.string(),
})

export const capabilityInvokePlanSchema = z.object({
    status: z.literal('plan'),
    capabilityId: z.string(),
    planHash: z.string(),
    expiresAt: z.string(),
    summary: z.string(),
    risk: capabilityRiskSchema,
    requiredPermissions: z.array(z.string()),
    next: z.string(),
    auditId: z.string(),
})

export const capabilityInvokeOutputSchema = z.discriminatedUnion('status', [
    capabilityInvokeCompletedSchema,
    capabilityInvokePlanSchema,
])

export type CapabilityInvokeOutput = z.infer<
    typeof capabilityInvokeOutputSchema
>
