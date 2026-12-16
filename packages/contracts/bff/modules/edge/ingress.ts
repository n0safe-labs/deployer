import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * INGRESS — the console's middleware configuration surface.
 *
 * The fleet tier owns the rules (kind catalogue, scoped value ladder, preview); this contract is
 * the screen shape the browser binds. It mirrors the fleet contract field for field on purpose:
 * the BFF declares its own public surface (no service namespace leaks), and the service is free
 * to evolve behind it.
 *
 * Every exported symbol is prefixed `ingress` because `index.ts` re-exports every module.
 */

export const ingressScopeKindSchema = z.enum(['global', 'group', 'service'])
export type IngressScopeKind = z.output<typeof ingressScopeKindSchema>

/**
 * The placeholder a secret middleware config reads back with.
 *
 * A secret kind (`basicAuth`, `digestAuth`) stores `user:hash` entries in `config.users`. Reads
 * return every credential as `user:***` (or `***` for a bare string), and the fleet service never
 * persists the sentinel: an update must echo a masked entry back to keep the stored hash, and must
 * supply a real `user:hash` to replace it. A bare `***` cannot be resolved and is refused, so a new
 * middleware can only be created with a genuine credential.
 */
export const INGRESS_SECRET_MASK = '***'

/** Mirrors the DB check constraint on middleware_values and ingress_config_snapshots. */
export const ingressEnvKindSchema = z.enum([
    'production',
    'staging',
    'development',
    'custom',
])
export type IngressEnvKind = z.output<typeof ingressEnvKindSchema>

export const ingressKindSchema = z.object({
    id: z.string().min(1),
    traefikKey: z.string().min(1),
    label: z.string().min(1),
    phase: z.enum(['request', 'response', 'auth', 'routing']),
    /** True when the config carries a credential: a read must not echo it. */
    secret: z.boolean(),
    /** JSON Schema for the instance config: the form is generated from it. */
    configSchema: z.record(z.string(), z.unknown()),
    requirements: z
        .object({
            tls: z.boolean().optional(),
            traefikMin: z.string().optional(),
        })
        .optional(),
})
export type IngressKind = z.output<typeof ingressKindSchema>

export const ingressMiddlewareSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1),
    kind: z.string().min(1),
    kindVersion: z.number().int().positive(),
    scopeKind: ingressScopeKindSchema,
    groupId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    owner: z.enum(['operator', 'generated']),
    description: z.string().nullable(),
    /**
     * For a secret kind this is the MASKED config: `users: ['alice:***']`. Echo a masked entry on
     * update to keep the stored hash; a new `user:hash` replaces it. The sentinel is never stored.
     */
    config: z.record(z.string(), z.unknown()),
    enabled: z.boolean(),
    /** Optimistic concurrency: send it back on update; a mismatch is 409. */
    rowVersion: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type IngressMiddleware = z.output<typeof ingressMiddlewareSchema>

export const ingressCreateMiddlewareSchema = z
    .object({
        name: z.string().min(1).max(100),
        kind: z.string().min(1),
        description: z.string().nullable().optional(),
        config: z.record(z.string(), z.unknown()).default({}),
        enabled: z.boolean().default(true),
        scopeKind: ingressScopeKindSchema.default('global'),
        groupId: z.uuid().nullable().optional(),
        serviceId: z.uuid().nullable().optional(),
    })
    .strict()
export type IngressCreateMiddleware = z.output<
    typeof ingressCreateMiddlewareSchema
>

export const ingressUpdateMiddlewareSchema = z
    .object({
        name: z.string().min(1).max(100).optional(),
        description: z.string().nullable().optional(),
        /**
         * The full config for the kind. For a secret kind, echo the masked entries the read
         * returned (`user:***`) to keep the stored hash, or supply a genuine `user:hash` to
         * replace one. A bare `***` cannot be resolved and is refused; the sentinel is never
         * persisted.
         */
        config: z.record(z.string(), z.unknown()).optional(),
        enabled: z.boolean().optional(),
        rowVersion: z.number().int().positive(),
    })
    .strict()
export type IngressUpdateMiddleware = z.output<
    typeof ingressUpdateMiddlewareSchema
>

export const ingressValueSchema = z.object({
    id: z.uuid(),
    definitionId: z.uuid(),
    scopeKind: ingressScopeKindSchema,
    groupId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    envKind: ingressEnvKindSchema.nullable(),
    /**
     * For a secret kind this is the MASKED delta: `users: ['alice:***']`. Echo a masked entry on
     * upsert to keep the stored hash; a new `user:hash` replaces it. The sentinel is never stored.
     */
    config: z.record(z.string(), z.unknown()),
    enforced: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type IngressValue = z.output<typeof ingressValueSchema>

export const ingressUpsertValueSchema = z
    .object({
        scopeKind: ingressScopeKindSchema.default('global'),
        groupId: z.uuid().nullable().optional(),
        serviceId: z.uuid().nullable().optional(),
        envKind: ingressEnvKindSchema.nullable().optional(),
        /**
         * A delta over the definition's config. For a secret kind, echo a masked entry
         * (`user:***`) to keep the stored hash, or supply a genuine `user:hash` to replace it.
         */
        config: z.record(z.string(), z.unknown()),
        enforced: z.boolean().default(false),
    })
    .strict()
export type IngressUpsertValue = z.output<typeof ingressUpsertValueSchema>

export const ingressPreviewIssueEntrySchema = z.object({
    path: z.string(),
    message: z.string().min(1),
})

export const ingressPreviewItemSchema = z.object({
    definitionId: z.uuid(),
    name: z.string().min(1),
    kind: z.string().min(1),
    enabled: z.boolean(),
    /** A secret kind's effective config, masked with `INGRESS_SECRET_MASK`. */
    config: z.record(z.string(), z.unknown()),
    /** Top-level key → the value row that last set it. */
    sources: z.record(z.string(), z.uuid()),
    enforced: z.array(z.string().min(1)),
    suppressed: z.array(
        z.object({
            key: z.string().min(1),
            valueId: z.uuid(),
            by: z.uuid(),
        })
    ),
    /** The Traefik object, or null when the config is refused. Secrets are masked. */
    rendered: z.record(z.string(), z.unknown()).nullable(),
    issues: z.array(ingressPreviewIssueEntrySchema),
})
export type IngressPreviewItem = z.output<typeof ingressPreviewItemSchema>

export const ingressPreviewIssueSchema = z.object({
    definitionId: z.uuid(),
    name: z.string().min(1),
    code: z.enum(['unknown-kind', 'disabled', 'invalid']),
    message: z.string().min(1),
})
export type IngressPreviewIssue = z.output<typeof ingressPreviewIssueSchema>

export const ingressPreviewSchema = z.object({
    items: z.array(ingressPreviewItemSchema),
    issues: z.array(ingressPreviewIssueSchema),
})
export type IngressPreview = z.output<typeof ingressPreviewSchema>

const kindOps = standard.zod(ingressKindSchema, 'ingressKind')

export const ingressKindsContract = kindOps
    .list()
    .path('/ingress/kinds')
    .input(z.object({}))
    .output(z.object({ kinds: z.array(ingressKindSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const middlewareOps = standard.zod(ingressMiddlewareSchema, 'ingressMiddleware')

export const ingressListContract = middlewareOps
    .list()
    .path('/ingress/middlewares')
    .input(z.object({}))
    .output(z.object({ items: z.array(ingressMiddlewareSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressGetContract = middlewareOps
    .read()
    .input((b) => b.params((p) => p`/ingress/middlewares/${p('id', z.uuid())}`))
    .output(ingressMiddlewareSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressCreateContract = middlewareOps
    .create()
    .path('/ingress/middlewares')
    .input((b) => b.body(ingressCreateMiddlewareSchema))
    .output(ingressMiddlewareSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressUpdateContract = middlewareOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/ingress/middlewares/${p('id', z.uuid())}`)
            .body(ingressUpdateMiddlewareSchema)
    )
    .output(ingressMiddlewareSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressRemoveContract = middlewareOps
    .delete()
    .input((b) => b.params((p) => p`/ingress/middlewares/${p('id', z.uuid())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const valueOps = standard.zod(ingressValueSchema, 'ingressValue')

export const ingressValuesContract = valueOps
    .list()
    .input((b) =>
        b.params((p) => p`/ingress/middlewares/${p('id', z.uuid())}/values`)
    )
    .output(z.object({ items: z.array(ingressValueSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressUpsertValueContract = valueOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/ingress/middlewares/${p('id', z.uuid())}/values`)
            .body(ingressUpsertValueSchema)
    )
    .output(ingressValueSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressDeleteValueContract = valueOps
    .delete()
    .input((b) =>
        b.params(
            (p) =>
                p`/ingress/middlewares/${p('id', z.uuid())}/values/${p(
                    'valueId',
                    z.uuid()
                )}`
        )
    )
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const previewOps = standard.zod(ingressPreviewSchema, 'ingressPreview')

/** The effective config for one scope and environment, with provenance and refusals. */
export const ingressPreviewContract = previewOps
    .create()
    .path('/ingress/preview')
    .input((b) =>
        b.body(
            z.object({
                envKind: ingressEnvKindSchema,
                groupId: z.uuid().nullable().optional(),
                serviceId: z.uuid().nullable().optional(),
                definitionIds: z.array(z.uuid()).optional(),
            })
        )
    )
    .output(ingressPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── chains ─────────────────────────────────────────────────────────────────

export const ingressChainEntrySchema = z.object({
    id: z.uuid(),
    definitionId: z.uuid(),
    position: z.number().int().nonnegative(),
    /** A secret definition's overrides are masked with `INGRESS_SECRET_MASK` on read. */
    overrides: z.record(z.string(), z.unknown()),
    enabled: z.boolean(),
})
export type IngressChainEntry = z.output<typeof ingressChainEntrySchema>

export const ingressChainSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1),
    scopeKind: ingressScopeKindSchema,
    groupId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    owner: z.enum(['operator', 'generated']),
    description: z.string().nullable(),
    enabled: z.boolean(),
    rowVersion: z.number().int().positive(),
    entries: z.array(ingressChainEntrySchema),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type IngressChain = z.output<typeof ingressChainSchema>

export const ingressChainEntryInputSchema = z
    .object({
        definitionId: z.uuid(),
        overrides: z.record(z.string(), z.unknown()).default({}),
        enabled: z.boolean().default(true),
    })
    .strict()

export const ingressCreateChainSchema = z
    .object({
        name: z.string().min(1).max(100),
        description: z.string().nullable().optional(),
        enabled: z.boolean().default(true),
        scopeKind: ingressScopeKindSchema.default('global'),
        groupId: z.uuid().nullable().optional(),
        serviceId: z.uuid().nullable().optional(),
        entries: z.array(ingressChainEntryInputSchema).default([]),
    })
    .strict()
export type IngressCreateChain = z.output<typeof ingressCreateChainSchema>

export const ingressUpdateChainSchema = z
    .object({
        name: z.string().min(1).max(100).optional(),
        description: z.string().nullable().optional(),
        enabled: z.boolean().optional(),
        rowVersion: z.number().int().positive(),
        entries: z.array(ingressChainEntryInputSchema).optional(),
    })
    .strict()
export type IngressUpdateChain = z.output<typeof ingressUpdateChainSchema>

export const ingressChainPreviewSchema = z.object({
    items: z.array(
        z.object({
            definitionId: z.uuid(),
            name: z.string().min(1),
            kind: z.string().min(1),
            position: z.number().int().nonnegative(),
            enabled: z.boolean(),
            /** The Traefik object with a secret kind's credentials masked. */
            rendered: z.record(z.string(), z.unknown()).nullable(),
            issues: z.array(
                z.object({
                    path: z.string(),
                    message: z.string().min(1),
                })
            ),
        })
    ),
    issues: z.array(ingressPreviewIssueSchema),
})
export type IngressChainPreview = z.output<typeof ingressChainPreviewSchema>

const chainOps = standard.zod(ingressChainSchema, 'ingressChain')

export const ingressChainListContract = chainOps
    .list()
    .path('/ingress/chains')
    .input(z.object({}))
    .output(z.object({ items: z.array(ingressChainSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressChainGetContract = chainOps
    .read()
    .input((b) => b.params((p) => p`/ingress/chains/${p('id', z.uuid())}`))
    .output(ingressChainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressChainCreateContract = chainOps
    .create()
    .path('/ingress/chains')
    .input((b) => b.body(ingressCreateChainSchema))
    .output(ingressChainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressChainUpdateContract = chainOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/ingress/chains/${p('id', z.uuid())}`)
            .body(ingressUpdateChainSchema)
    )
    .output(ingressChainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressChainRemoveContract = chainOps
    .delete()
    .input((b) => b.params((p) => p`/ingress/chains/${p('id', z.uuid())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const chainPreviewOps = standard.zod(
    ingressChainPreviewSchema,
    'ingressChainPreview'
)

export const ingressChainPreviewContract = chainPreviewOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/ingress/chains/${p('id', z.uuid())}/preview`)
            .body(
                z.object({
                    envKind: ingressEnvKindSchema,
                    groupId: z.uuid().nullable().optional(),
                    serviceId: z.uuid().nullable().optional(),
                })
            )
    )
    .output(ingressChainPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffIngressChainContract = {
    list: ingressChainListContract,
    get: ingressChainGetContract,
    create: ingressChainCreateContract,
    update: ingressChainUpdateContract,
    remove: ingressChainRemoveContract,
    preview: ingressChainPreviewContract,
}

export type IngressChainContract = typeof bffIngressChainContract

// ─── routes, publish, snapshots ─────────────────────────────────────────────

export const ingressRouteMatcherSchema = z.object({
    hosts: z.array(z.string().min(1).max(253)).min(1),
    pathPrefix: z
        .string()
        .max(255)
        .regex(/^\/[A-Za-z0-9/_.-]*$/)
        .nullable()
        .default(null),
    methods: z
        .array(
            z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
        )
        .default([]),
    headers: z.record(z.string(), z.string()).default({}),
})
export type IngressRouteMatcher = z.output<typeof ingressRouteMatcherSchema>

export const ingressRouteSplitSchema = z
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

export const ingressRouteExternalUrlSchema = z
    .string()
    .max(2048)
    .refine(
        (value) =>
            /^https?:\/\//i.test(value) &&
            (() => {
                try {
                    return new URL(value).host !== ''
                } catch {
                    return false
                }
            })(),
        'externalUrl must be an absolute http(s) URL'
    )

export const ingressRouteSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1),
    owner: z.enum(['operator', 'generated']),
    source: z.enum(['platform', 'mapping', 'deploy', 'preview']),
    sourceRef: z.string().nullable(),
    serviceId: z.uuid(),
    serviceName: z.string().min(1),
    /** Null when `externalUrl` names the origin. */
    port: z.number().int().positive().nullable(),
    /** An origin outside the overlay (an ExternalName Service such as a CDN). */
    externalUrl: z.string().nullable(),
    protocol: z.enum(['http', 'https', 'udp']),
    matcher: ingressRouteMatcherSchema,
    priority: z.number().int().positive().nullable(),
    chains: z.array(z.uuid()),
    tls: z.enum(['inherit', 'acme', 'edge', 'none']),
    split: ingressRouteSplitSchema.nullable(),
    visibility: z.enum(['private', 'public']),
    enabled: z.boolean(),
    rowVersion: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type IngressRoute = z.output<typeof ingressRouteSchema>

export const ingressCreateRouteSchema = z
    .object({
        name: z
            .string()
            .min(1)
            .max(63)
            .regex(/^[a-z0-9][a-z0-9-]*$/),
        /** The owning service; still required when an external origin is the target. */
        serviceId: z.uuid(),
        /** Null/absent when `externalUrl` names the origin. */
        port: z.number().int().min(1).max(65535).nullable().default(null),
        externalUrl: ingressRouteExternalUrlSchema.nullable().default(null),
        protocol: z.enum(['http', 'https', 'udp']).default('http'),
        matcher: ingressRouteMatcherSchema,
        priority: z.number().int().min(1).nullable().default(null),
        chains: z.array(z.uuid()).default([]),
        tls: z.enum(['inherit', 'acme', 'edge', 'none']).default('inherit'),
        split: ingressRouteSplitSchema.nullable().default(null),
        visibility: z.enum(['private', 'public']).default('public'),
        enabled: z.boolean().default(true),
    })
    .strict()
export type IngressCreateRoute = z.output<typeof ingressCreateRouteSchema>

export const ingressUpdateRouteSchema = z
    .object({
        name: z
            .string()
            .min(1)
            .max(63)
            .regex(/^[a-z0-9][a-z0-9-]*$/)
            .optional(),
        port: z.number().int().min(1).max(65535).nullable().optional(),
        externalUrl: ingressRouteExternalUrlSchema.nullable().optional(),
        protocol: z.enum(['http', 'https']).optional(),
        matcher: ingressRouteMatcherSchema.optional(),
        priority: z.number().int().min(1).nullable().optional(),
        chains: z.array(z.uuid()).optional(),
        tls: z.enum(['inherit', 'acme', 'edge', 'none']).optional(),
        split: ingressRouteSplitSchema.nullable().optional(),
        visibility: z.enum(['private', 'public']).optional(),
        enabled: z.boolean().optional(),
        rowVersion: z.number().int().positive(),
    })
    .strict()
export type IngressUpdateRoute = z.output<typeof ingressUpdateRouteSchema>

export const ingressCompiledSchema = z.object({
    envKind: ingressEnvKindSchema,
    snapshotId: z.uuid(),
    hash: z.string().min(1),
    /** The published lane documents; secret middleware credentials are masked on read. */
    content: z.record(z.string(), z.unknown()),
})
export type IngressCompiled = z.output<typeof ingressCompiledSchema>

export const ingressSnapshotSchema = z.object({
    id: z.uuid(),
    envKind: ingressEnvKindSchema,
    hash: z.string().min(1),
    reason: z.string().min(1),
    actor: z.string().nullable(),
    source: z.enum(['publish', 'rollback', 'backfill']),
    active: z.boolean(),
    restoredFrom: z.uuid().nullable(),
    createdAt: z.string(),
})
export type IngressSnapshot = z.output<typeof ingressSnapshotSchema>

export const ingressPublishResultSchema = z.object({
    snapshotId: z.uuid(),
    hash: z.string().min(1),
    envKind: ingressEnvKindSchema,
    createdAt: z.string(),
    noop: z.boolean(),
})
export type IngressPublishResult = z.output<typeof ingressPublishResultSchema>

const routeOps = standard.zod(ingressRouteSchema, 'ingressRoute')

const routeList = routeOps
    .list()
    .path('/ingress/routes')
    .input(z.object({}))
    .output(z.object({ items: z.array(ingressRouteSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeGet = routeOps
    .read()
    .input((b) => b.params((p) => p`/ingress/routes/${p('id', z.uuid())}`))
    .output(ingressRouteSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeCreate = routeOps
    .create()
    .path('/ingress/routes')
    .input((b) => b.body(ingressCreateRouteSchema))
    .output(ingressRouteSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeUpdate = routeOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/ingress/routes/${p('id', z.uuid())}`)
            .body(ingressUpdateRouteSchema)
    )
    .output(ingressRouteSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeRemove = routeOps
    .delete()
    .input((b) => b.params((p) => p`/ingress/routes/${p('id', z.uuid())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const compiledOps = standard.zod(ingressCompiledSchema, 'ingressCompiled')
const compiled = compiledOps
    .read()
    .path('/ingress/compiled')
    .input((b) => b.query(z.object({ envKind: ingressEnvKindSchema })))
    .output(ingressCompiledSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const publishOps = standard.zod(
    ingressPublishResultSchema,
    'ingressPublishResult'
)
const publish = publishOps
    .create()
    .path('/ingress/publish')
    .input((b) =>
        b.body(
            z.object({
                envKind: ingressEnvKindSchema,
                lane: z.string().min(1).optional(),
                reason: z.string().min(1).max(500),
            })
        )
    )
    .output(ingressPublishResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const snapshotOps = standard.zod(ingressSnapshotSchema, 'ingressSnapshot')
const snapshots = snapshotOps
    .list()
    .path('/ingress/snapshots')
    .input((b) =>
        b.query(
            z.object({
                envKind: ingressEnvKindSchema.optional(),
                limit: z.number().int().min(1).max(200).optional(),
            })
        )
    )
    .output(z.object({ items: z.array(ingressSnapshotSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const rollback = publishOps
    .create()
    .path('/ingress/rollback')
    .input((b) =>
        b.body(
            z.object({
                snapshotId: z.uuid(),
                reason: z.string().min(1).max(500),
            })
        )
    )
    .output(ingressPublishResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressRoutesContract = {
    list: routeList,
    get: routeGet,
    create: routeCreate,
    update: routeUpdate,
    remove: routeRemove,
}

export const ingressPublishContract = {
    compiled,
    publish,
    snapshots,
    rollback,
}

export type IngressRoutesContract = typeof ingressRoutesContract
export type IngressPublishContract = typeof ingressPublishContract

// router object (moved here because it references the blocks above)
export const bffIngressContract = {
    kinds: ingressKindsContract,
    list: ingressListContract,
    get: ingressGetContract,
    create: ingressCreateContract,
    update: ingressUpdateContract,
    remove: ingressRemoveContract,
    values: ingressValuesContract,
    upsertValue: ingressUpsertValueContract,
    deleteValue: ingressDeleteValueContract,
    preview: ingressPreviewContract,
    chains: bffIngressChainContract,
    routes: ingressRoutesContract,
    ...ingressPublishContract,
}

export type IngressContract = typeof bffIngressContract
