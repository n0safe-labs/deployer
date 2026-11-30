import z from 'zod/v4'

/**
 * Ingress middleware configuration (docs/architecture/22c, 26 §6).
 *
 * A definition is a typed middleware with a base config; a value is a scoped delta over it.
 * The kinds themselves live in `@deployer/capabilities` (schema + rules + exact render); this
 * module only carries their id, so a new kind ships without a contracts release.
 */

export const middlewareScopeKindSchema = z.enum(['global', 'group', 'service'])
export type MiddlewareScopeKind = z.infer<typeof middlewareScopeKindSchema>

export const middlewarePhaseSchema = z.enum([
    'request',
    'response',
    'auth',
    'routing',
])

/** One kind as the console consumes it; `configSchema` is a JSON Schema for the instance config. */
export const middlewareKindInfoSchema = z.object({
    id: z.string().min(1),
    traefikKey: z.string().min(1),
    label: z.string().min(1),
    phase: middlewarePhaseSchema,
    /** True when the config carries a credential: reads must not echo it. */
    secret: z.boolean(),
    configSchema: z.record(z.string(), z.unknown()),
    requirements: z
        .object({
            tls: z.boolean().optional(),
            traefikMin: z.string().optional(),
        })
        .optional(),
})
export type MiddlewareKindInfo = z.infer<typeof middlewareKindInfoSchema>

export const middlewareDefinitionSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1),
    kind: z.string().min(1),
    kindVersion: z.number().int().positive(),
    scopeKind: middlewareScopeKindSchema,
    groupId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    owner: z.enum(['operator', 'generated']),
    description: z.string().nullable(),
    config: z.record(z.string(), z.unknown()),
    enabled: z.boolean(),
    rowVersion: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type MiddlewareDefinitionView = z.infer<
    typeof middlewareDefinitionSchema
>

const scopeInputShape = {
    scopeKind: middlewareScopeKindSchema.default('global'),
    groupId: z.uuid().nullable().optional(),
    serviceId: z.uuid().nullable().optional(),
}

export const createMiddlewareDefinitionSchema = z
    .object({
        name: z.string().min(1).max(100),
        kind: z.string().min(1),
        description: z.string().nullable().optional(),
        config: z.record(z.string(), z.unknown()).default({}),
        enabled: z.boolean().default(true),
        ...scopeInputShape,
    })
    .strict()
export type CreateMiddlewareDefinitionInput = z.infer<
    typeof createMiddlewareDefinitionSchema
>

export const updateMiddlewareDefinitionSchema = z
    .object({
        name: z.string().min(1).max(100).optional(),
        description: z.string().nullable().optional(),
        config: z.record(z.string(), z.unknown()).optional(),
        enabled: z.boolean().optional(),
        /** Optimistic concurrency: the `rowVersion` the caller read. */
        rowVersion: z.number().int().positive(),
    })
    .strict()
export type UpdateMiddlewareDefinitionInput = z.infer<
    typeof updateMiddlewareDefinitionSchema
>

export const middlewareValueSchema = z.object({
    id: z.uuid(),
    definitionId: z.uuid(),
    scopeKind: middlewareScopeKindSchema,
    groupId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    envKind: z.string().nullable(),
    config: z.record(z.string(), z.unknown()),
    enforced: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type MiddlewareValueView = z.infer<typeof middlewareValueSchema>

export const upsertMiddlewareValueSchema = z
    .object({
        scopeKind: middlewareScopeKindSchema.default('global'),
        groupId: z.uuid().nullable().optional(),
        serviceId: z.uuid().nullable().optional(),
        /** A specific environment name, or null/absent for every environment. */
        envKind: z.string().min(1).nullable().optional(),
        config: z.record(z.string(), z.unknown()),
        enforced: z.boolean().default(false),
    })
    .strict()
export type UpsertMiddlewareValueInput = z.infer<
    typeof upsertMiddlewareValueSchema
>

/** Provenance for one key: the value row that last set it. */
export const middlewareKeySourceSchema = z.object({
    key: z.string().min(1),
    valueId: z.uuid(),
})

export const suppressedMiddlewareKeySchema = z.object({
    key: z.string().min(1),
    valueId: z.uuid(),
    by: z.uuid(),
})

export const middlewareIssueSchema = z.object({
    path: z.string(),
    message: z.string().min(1),
})

export const middlewarePreviewItemSchema = z.object({
    definitionId: z.uuid(),
    name: z.string().min(1),
    kind: z.string().min(1),
    enabled: z.boolean(),
    config: z.record(z.string(), z.unknown()),
    sources: z.record(z.string(), z.uuid()),
    enforced: z.array(z.string().min(1)),
    suppressed: z.array(suppressedMiddlewareKeySchema),
    /** The Traefik object, or null when the config is refused. */
    rendered: z.record(z.string(), z.unknown()).nullable(),
    issues: z.array(middlewareIssueSchema),
})
export type MiddlewarePreviewItem = z.infer<typeof middlewarePreviewItemSchema>

export const middlewarePreviewIssueSchema = z.object({
    definitionId: z.uuid(),
    name: z.string().min(1),
    code: z.enum(['unknown-kind', 'disabled', 'invalid']),
    message: z.string().min(1),
})

export const middlewarePreviewSchema = z.object({
    items: z.array(middlewarePreviewItemSchema),
    issues: z.array(middlewarePreviewIssueSchema),
})
export type MiddlewarePreview = z.infer<typeof middlewarePreviewSchema>

// ─── chains ─────────────────────────────────────────────────────────────────

export const middlewareChainEntrySchema = z.object({
    id: z.uuid(),
    definitionId: z.uuid(),
    /** Order inside the chain; assigned from the array index on write. */
    position: z.number().int().nonnegative(),
    overrides: z.record(z.string(), z.unknown()),
    enabled: z.boolean(),
})
export type MiddlewareChainEntryView = z.infer<
    typeof middlewareChainEntrySchema
>

export const middlewareChainSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1),
    scopeKind: middlewareScopeKindSchema,
    groupId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    owner: z.enum(['operator', 'generated']),
    description: z.string().nullable(),
    enabled: z.boolean(),
    rowVersion: z.number().int().positive(),
    entries: z.array(middlewareChainEntrySchema),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type MiddlewareChainView = z.infer<typeof middlewareChainSchema>

export const createMiddlewareChainEntrySchema = z
    .object({
        definitionId: z.uuid(),
        overrides: z.record(z.string(), z.unknown()).default({}),
        enabled: z.boolean().default(true),
    })
    .strict()

export const createMiddlewareChainSchema = z
    .object({
        name: z.string().min(1).max(100),
        description: z.string().nullable().optional(),
        enabled: z.boolean().default(true),
        ...scopeInputShape,
        entries: z.array(createMiddlewareChainEntrySchema).default([]),
    })
    .strict()
export type CreateMiddlewareChainInput = z.infer<
    typeof createMiddlewareChainSchema
>

export const updateMiddlewareChainSchema = z
    .object({
        name: z.string().min(1).max(100).optional(),
        description: z.string().nullable().optional(),
        enabled: z.boolean().optional(),
        rowVersion: z.number().int().positive(),
        /** Present = full replacement; absent = keep the entries. */
        entries: z.array(createMiddlewareChainEntrySchema).optional(),
    })
    .strict()
export type UpdateMiddlewareChainInput = z.infer<
    typeof updateMiddlewareChainSchema
>

/** One entry of a chain as it will render, in order. */
export const middlewareChainPreviewItemSchema = z.object({
    definitionId: z.uuid(),
    name: z.string().min(1),
    kind: z.string().min(1),
    position: z.number().int().nonnegative(),
    enabled: z.boolean(),
    rendered: z.record(z.string(), z.unknown()).nullable(),
    issues: z.array(middlewareIssueSchema),
})

export const middlewareChainPreviewSchema = z.object({
    items: z.array(middlewareChainPreviewItemSchema),
    issues: z.array(middlewarePreviewIssueSchema),
})
export type MiddlewareChainPreview = z.infer<
    typeof middlewareChainPreviewSchema
>

// ─── routes, publish, snapshots ─────────────────────────────────────────────

export const routeMatcherSchema = z
    .object({
        hosts: z.array(z.string().min(1).max(253)).min(1),
        pathPrefix: z
            .string()
            .max(255)
            .regex(/^\/[A-Za-z0-9/_.-]*$/)
            .nullable()
            .default(null),
        methods: z
            .array(
                z.enum([
                    'GET',
                    'HEAD',
                    'POST',
                    'PUT',
                    'PATCH',
                    'DELETE',
                    'OPTIONS',
                ])
            )
            .default([]),
        headers: z.record(z.string(), z.string()).default({}),
    })
    .strict()
export type RouteMatcher = z.infer<typeof routeMatcherSchema>

export const routeSplitSchema = z
    .object({
        backends: z
            .array(
                z.object({
                    serviceId: z.uuid(),
                    port: z.number().int().min(1).max(65535),
                    weight: z.number().int().min(1).max(99),
                })
            )
            .min(2)
            .max(8),
    })
    .refine(
        (split) =>
            split.backends.reduce((sum, backend) => sum + backend.weight, 0) ===
            100,
        'weights must sum to 100'
    )
export type RouteSplit = z.infer<typeof routeSplitSchema>

/** An absolute http(s) URL with a host, matching the `ingress_routes` check. */
export const routeExternalUrlSchema = z
    .string()
    .max(2048)
    .refine((value) => {
        if (!/^https?:\/\//i.test(value)) return false
        try {
            return new URL(value).host !== ''
        } catch {
            return false
        }
    }, 'externalUrl must be an absolute http(s) URL')

export const ingressRouteSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1),
    owner: z.enum(['operator', 'generated']),
    source: z.enum(['platform', 'mapping', 'deploy', 'preview']),
    sourceRef: z.string().nullable(),
    serviceId: z.uuid(),
    /** The target service's name, so a console does not need a second read. */
    serviceName: z.string().min(1),
    /** Null when `externalUrl` names the origin. */
    port: z.number().int().positive().nullable(),
    /** An origin outside the overlay (an ExternalName Service such as a CDN). */
    externalUrl: z.string().nullable(),
    protocol: z.enum(['http', 'https', 'udp']),
    matcher: routeMatcherSchema,
    priority: z.number().int().positive().nullable(),
    chains: z.array(z.uuid()),
    tls: z.enum(['inherit', 'acme', 'edge', 'none']),
    split: routeSplitSchema.nullable(),
    visibility: z.enum(['private', 'public']),
    enabled: z.boolean(),
    rowVersion: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type IngressRouteView = z.infer<typeof ingressRouteSchema>

const routeInputShape = {
    name: z
        .string()
        .min(1)
        .max(63)
        .regex(/^[a-z0-9][a-z0-9-]*$/),
    /** The owning service; still required when an external origin is the target. */
    serviceId: z.uuid(),
    /** Null/absent when `externalUrl` names the origin. */
    port: z.number().int().min(1).max(65535).nullable().default(null),
    externalUrl: routeExternalUrlSchema.nullable().default(null),
    protocol: z.enum(['http', 'https', 'udp']).default('http'),
    matcher: routeMatcherSchema,
    priority: z.number().int().min(1).nullable().default(null),
    chains: z.array(z.uuid()).default([]),
    tls: z.enum(['inherit', 'acme', 'edge', 'none']).default('inherit'),
    split: routeSplitSchema.nullable().default(null),
    visibility: z.enum(['private', 'public']).default('public'),
    enabled: z.boolean().default(true),
}

/** One target only: an external origin excludes a port and a split; otherwise a port is required. */
function refineRouteTarget(
    route: { port: number | null; externalUrl: string | null; split: unknown },
    ctx: z.RefinementCtx
): void {
    if (route.externalUrl !== null) {
        if (route.port !== null) {
            ctx.addIssue({
                code: 'custom',
                path: ['port'],
                message: 'An external route cannot also set a port.',
            })
        }
        if (route.split !== null && route.split !== undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['split'],
                message: 'An external route cannot also set a split.',
            })
        }
        return
    }
    if (route.port === null) {
        ctx.addIssue({
            code: 'custom',
            path: ['port'],
            message: 'A route needs a port or an externalUrl.',
        })
    }
}

export const createIngressRouteSchema = z
    .object(routeInputShape)
    .strict()
    .superRefine(refineRouteTarget)
export type CreateIngressRouteInput = z.infer<typeof createIngressRouteSchema>

export const updateIngressRouteSchema = z
    .object({
        name: routeInputShape.name.optional(),
        port: routeInputShape.port.optional(),
        externalUrl: routeInputShape.externalUrl.optional(),
        protocol: routeInputShape.protocol.optional(),
        matcher: routeInputShape.matcher.optional(),
        priority: routeInputShape.priority.optional(),
        chains: routeInputShape.chains.optional(),
        tls: routeInputShape.tls.optional(),
        split: routeInputShape.split.optional(),
        visibility: routeInputShape.visibility.optional(),
        enabled: routeInputShape.enabled.optional(),
        rowVersion: z.number().int().positive(),
    })
    .strict()
export type UpdateIngressRouteInput = z.infer<typeof updateIngressRouteSchema>

export const ingressCompiledSchema = z.object({
    envKind: z.string().min(1),
    snapshotId: z.uuid(),
    hash: z.string().min(1),
    content: z.record(z.string(), z.unknown()),
})
export type IngressCompiled = z.infer<typeof ingressCompiledSchema>

export const ingressSnapshotSchema = z.object({
    id: z.uuid(),
    envKind: z.string().min(1),
    hash: z.string().min(1),
    reason: z.string().min(1),
    actor: z.string().nullable(),
    source: z.enum(['publish', 'rollback', 'backfill']),
    active: z.boolean(),
    restoredFrom: z.uuid().nullable(),
    createdAt: z.string(),
})
export type IngressSnapshotView = z.infer<typeof ingressSnapshotSchema>

export const ingressPublishResultSchema = z.object({
    snapshotId: z.uuid(),
    hash: z.string().min(1),
    envKind: z.string().min(1),
    createdAt: z.string(),
    noop: z.boolean(),
})
export type IngressPublishResult = z.infer<typeof ingressPublishResultSchema>
