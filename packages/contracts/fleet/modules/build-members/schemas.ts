import z from 'zod/v4'

export const BUILDER_MEMBER_KIND = 'builder' as const
export const BUILDER_CAPABILITY_CATALOG = [
    'buildkit-rootless',
    'attestation-sign',
    'egress-allowlist',
    'sbom',
] as const

const NODE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const LABEL_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$/
const CONTROL_SOCKET_VALUE =
    /\/var\/run\/docker\.sock|docker\.sock|\/run\/deployer-node|\/run\/deployer\/|\/var\/run\/deployer\//i

export const builderMemberKindSchema = z.literal(BUILDER_MEMBER_KIND)
export type BuilderMemberKind = z.output<typeof builderMemberKindSchema>

export const builderMemberCapabilitySchema = z.enum(BUILDER_CAPABILITY_CATALOG)
export type BuilderMemberCapability = z.output<
    typeof builderMemberCapabilitySchema
>

export const builderMemberCapabilitiesSchema = z
    .array(builderMemberCapabilitySchema)
    .min(1)
    .max(16)
    .refine(
        (value) => new Set(value).size === value.length,
        'Builder capabilities must be unique'
    )
export type BuilderMemberCapabilities = z.output<
    typeof builderMemberCapabilitiesSchema
>

export const builderMemberLabelsSchema = z
    .record(
        z.string().min(1).max(128).regex(LABEL_KEY_PATTERN),
        z
            .string()
            .max(512)
            .refine(
                (value) =>
                    !/[\r\n]/.test(value) && !value.includes('\u0000')
            )
    )
    .refine(
        (value) => Object.keys(value).length <= 64,
        'At most 64 labels are allowed'
    )

export const builderMemberEndpointSchema = z
    .string()
    .min(1)
    .max(512)
    .refine(
        (value) =>
            !/[\r\n]/.test(value) &&
            !value.includes('\u0000') &&
            !CONTROL_SOCKET_VALUE.test(value) &&
            !/DOCKER_HOST/i.test(value),
        'Builder endpoint must not name a Docker/control socket'
    )

export const builderEnrollmentPreviewInputSchema = z
    .object({
        nodeId: z.string().regex(NODE_ID_PATTERN),
        memberKind: builderMemberKindSchema,
        capabilities: builderMemberCapabilitiesSchema,
        region: z.string().trim().min(1).max(128).optional(),
        labels: builderMemberLabelsSchema.optional(),
        endpoint: builderMemberEndpointSchema.optional(),
        maxJobs: z.number().int().min(1).max(64).optional(),
        rootless: z.literal(true).optional(),
    })
    .strict()
export type BuilderEnrollmentPreviewInput = z.input<
    typeof builderEnrollmentPreviewInputSchema
>

export const builderEnrollmentPreviewSchema = z
    .object({
        nodeId: z.string().regex(NODE_ID_PATTERN),
        memberKind: builderMemberKindSchema,
        capabilities: builderMemberCapabilitiesSchema,
        region: z.string().nullable(),
        labels: z.record(z.string(), z.string()),
        maxJobs: z.number().int().min(1).max(64),
        rootless: z.literal(true),
        egressAllowlistRequired: z.literal(true),
        platformSecretIncluded: z.literal(false),
        swarmGrantIncluded: z.literal(false),
        databaseUrlIncluded: z.literal(false),
        joinTokenIncluded: z.literal(false),
        controlCredentialsIncluded: z.literal(false),
        manualPath: z.string().min(1).max(1000),
    })
    .strict()
export type BuilderEnrollmentPreview = z.output<
    typeof builderEnrollmentPreviewSchema
>

export const builderMemberSchema = z
    .object({
        id: z.uuid(),
        organizationId: z.string().min(1).max(128),
        nodeId: z.string().regex(NODE_ID_PATTERN),
        memberKind: builderMemberKindSchema,
        capabilities: builderMemberCapabilitiesSchema,
        status: z.enum(['online', 'draining', 'offline', 'revoked']),
        rootless: z.literal(true),
        labels: z.record(z.string(), z.string()),
        maxJobs: z.number().int().min(1).max(64),
        activeJobs: z.number().int().min(0).max(64),
        rowVersion: z.number().int().positive(),
    })
    .strict()
export type BuilderMember = z.output<typeof builderMemberSchema>

export const builderEnrollmentRefusalSchema = z.object({
    code: z.string().min(1).max(128),
    message: z.string().min(1).max(1000),
    reason: z.string().min(1).max(1000),
    dependency: z.string().min(1).max(128),
    manualPath: z.string().min(1).max(1000),
})
export type BuilderEnrollmentRefusal = z.output<
    typeof builderEnrollmentRefusalSchema
>
