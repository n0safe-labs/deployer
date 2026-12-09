import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * CDN configuration and purges, served by the runtime.
 *
 * ── ONE INGRESS, ONE CACHE LAYER ───────────────────────────────────────────
 * `host` names a host the existing ingress already publishes. This module
 * stores cache policy and asks a purge provider to invalidate it; it never
 * creates a route, a DNS record or a second ingress.
 *
 * ── `provider: 'none'` IS HONEST ───────────────────────────────────────────
 * Without purge credentials the configuration is declarative. The status read
 * says whether a provider is configured, and a purge returns a `refused` result
 * with `not_configured`. A purge is `purged` only after the provider answers
 * 2xx; no client may infer success from the absence of an error.
 */

export const cdnProviderSchema = z.enum(['none', 'http'])
export type CdnProvider = z.output<typeof cdnProviderSchema>

export const cdnPurgeKindSchema = z.enum(['all', 'path', 'tag'])
export type CdnPurgeKind = z.output<typeof cdnPurgeKindSchema>

export const cdnPurgeOutcomeSchema = z.enum(['purged', 'refused', 'failed'])
export type CdnPurgeOutcome = z.output<typeof cdnPurgeOutcomeSchema>

export const cdnPurgeReasonCodeSchema = z.enum([
    'not_configured',
    'provider_unreachable',
    'provider_rejected',
    'invalid_response',
    'invalid_target',
])
export type CdnPurgeReasonCode = z.output<typeof cdnPurgeReasonCodeSchema>

export const CDN_MAX_TTL_SECONDS = 31_536_000

/**
 * A cache rule. `pattern` is a path prefix, `ttlSeconds` is bounded to one year,
 * and two rules may not name the same pattern: a duplicate makes the precedence
 * ambiguous instead of the later rule winning by accident.
 */
export const cdnCacheRuleSchema = z.object({
    pattern: z
        .string()
        .trim()
        .min(1)
        .max(1024)
        .refine((value) => value.startsWith('/'), {
            message: 'A cache rule pattern must start with /',
        }),
    ttlSeconds: z.number().int().min(0).max(CDN_MAX_TTL_SECONDS),
    cacheable: z.boolean(),
    varyHeaders: z.array(z.string().trim().min(1).max(120)).max(32).optional(),
})
export type CdnCacheRule = z.output<typeof cdnCacheRuleSchema>

export const cdnHostSchema = z
    .string()
    .trim()
    .min(1)
    .max(253)
    .transform((value) => value.toLowerCase())
    .pipe(
        z
            .string()
            .regex(
                /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
                'Enter a lowercase hostname such as cdn.example.com'
            )
    )

export const cdnConfigurationSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid().nullable(),
    host: z.string(),
    provider: cdnProviderSchema,
    defaultTtlSeconds: z.number().int().min(0).max(CDN_MAX_TTL_SECONDS),
    cacheRules: z.array(cdnCacheRuleSchema),
    enabled: z.boolean(),
    /**
     * Whether the host currently appears in the active ingress publications.
     * A false value means "declarative": the configuration is stored, but no
     * ingress serves this host yet, and the screen must not show it as active.
     */
    hostPublished: z.boolean(),
    rowVersion: z.number().int().positive(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type CdnConfiguration = z.output<typeof cdnConfigurationSchema>

export const cdnPurgeSchema = z.object({
    id: z.uuid(),
    configId: z.uuid(),
    kind: cdnPurgeKindSchema,
    targets: z.array(z.string()),
    outcome: cdnPurgeOutcomeSchema,
    reasonCode: cdnPurgeReasonCodeSchema.nullable(),
    detail: z.record(z.string(), z.unknown()),
    actor: z.string().nullable(),
    createdAt: z.string(),
})
export type CdnPurge = z.output<typeof cdnPurgeSchema>

export const cdnPurgeResultSchema = z.object({
    outcome: cdnPurgeOutcomeSchema,
    reasonCode: cdnPurgeReasonCodeSchema.nullable(),
    detail: z.record(z.string(), z.unknown()),
    purgeId: z.uuid(),
    /** The ledger row, so the screen can render it without a second read. */
    purge: cdnPurgeSchema,
})
export type CdnPurgeResult = z.output<typeof cdnPurgeResultSchema>

export const cdnConfigurationListSchema = z.object({
    data: z.array(cdnConfigurationSchema),
    generatedAt: z.string(),
})
export type CdnConfigurationList = z.output<typeof cdnConfigurationListSchema>

export const cdnPurgesSchema = z.object({
    data: z.array(cdnPurgeSchema),
})
export type CdnPurges = z.output<typeof cdnPurgesSchema>

export const cdnHostStatusSchema = z.object({
    host: z.string(),
    /** True only when the active ingress publications serve this host. */
    published: z.boolean(),
    /** The configuration that names it, when one exists. */
    configurationId: z.uuid().nullable(),
})
export type CdnHostStatus = z.output<typeof cdnHostStatusSchema>

export const cdnStatusSchema = z.object({
    /** True only when BOTH purge credentials exist at call time. */
    providerConfigured: z.boolean(),
    /** The provider the purge adapter speaks, or `none` when it is not configured. */
    provider: cdnProviderSchema,
    hosts: z.array(cdnHostStatusSchema),
    /**
     * False when the published-ingress ledger could not be read. The screen then
     * says publication is unknown instead of claiming a host is unpublished.
     */
    publishedHostsKnown: z.boolean(),
    generatedAt: z.string(),
})
export type CdnStatus = z.output<typeof cdnStatusSchema>

export const cdnConfigurationCreateBodySchema = z.object({
    projectId: z.uuid().nullable().optional(),
    host: cdnHostSchema,
    provider: cdnProviderSchema.default('none'),
    defaultTtlSeconds: z
        .number()
        .int()
        .min(0)
        .max(CDN_MAX_TTL_SECONDS)
        .default(3600),
    cacheRules: z.array(cdnCacheRuleSchema).max(200).default([]),
    enabled: z.boolean().default(true),
})
export type CdnConfigurationCreateBody = z.output<
    typeof cdnConfigurationCreateBodySchema
>

export const cdnConfigurationUpdateBodySchema = z.object({
    provider: cdnProviderSchema.optional(),
    defaultTtlSeconds: z
        .number()
        .int()
        .min(0)
        .max(CDN_MAX_TTL_SECONDS)
        .optional(),
    cacheRules: z.array(cdnCacheRuleSchema).max(200).optional(),
    enabled: z.boolean().optional(),
    expectedRowVersion: z.number().int().min(1),
})
export type CdnConfigurationUpdateBody = z.output<
    typeof cdnConfigurationUpdateBodySchema
>

/**
 * `all` takes no targets; `path` accepts `/`-prefixed paths; `tag` accepts
 * non-empty tags. Duplicates are refused so the ledger says exactly what was
 * sent.
 */
export const cdnPurgeBodySchema = z
    .object({
        kind: cdnPurgeKindSchema,
        targets: z
            .array(z.string().trim().min(1).max(2048))
            .max(100)
            .default([]),
    })
    .refine(
        (body) =>
            body.kind === 'all'
                ? body.targets.length === 0
                : body.targets.length > 0,
        {
            message:
                'A purge of everything takes no targets; a path or tag purge needs at least one',
        }
    )
    .refine(
        (body) =>
            body.kind !== 'path' ||
            body.targets.every((target) => target.startsWith('/')),
        { message: 'A path target must start with /' }
    )
    .refine((body) => new Set(body.targets).size === body.targets.length, {
        message: 'A target may appear only once',
    })
export type CdnPurgeBody = z.output<typeof cdnPurgeBodySchema>

const cdnConfigurationOps = standard.zod(
    cdnConfigurationSchema,
    'cdnConfiguration'
)

export const cdnConfigurationListContract = cdnConfigurationOps
    .list()
    .path('/cdn/configurations')
    .input((b) =>
        b.query(
            z.object({
                projectId: z.uuid().optional(),
                limit: z.number().int().min(1).max(200).default(100),
            })
        )
    )
    .output(cdnConfigurationListSchema)
    .tags('CDN')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cdnConfigurationGetContract = cdnConfigurationOps
    .read()
    .path('/cdn/configurations/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(cdnConfigurationSchema)
    .tags('CDN')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cdnConfigurationCreateContract = cdnConfigurationOps
    .create()
    .path('/cdn/configurations')
    .input((b) => b.body(cdnConfigurationCreateBodySchema))
    .output(cdnConfigurationSchema)
    .tags('CDN')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cdnConfigurationUpdateContract = cdnConfigurationOps
    .patch()
    .path('/cdn/configurations/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(cdnConfigurationUpdateBodySchema)
    )
    .output(cdnConfigurationSchema)
    .tags('CDN')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cdnConfigurationDeleteContract = cdnConfigurationOps
    .delete()
    .path('/cdn/configurations/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('CDN')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** A typed refusal is a normal result: the purge ledger keeps every attempt. */
export const cdnPurgeContract = cdnConfigurationOps
    .create()
    .path('/cdn/configurations/{id}/purge')
    .input((b) => b.params(z.object({ id: z.uuid() })).body(cdnPurgeBodySchema))
    .output(cdnPurgeResultSchema)
    .tags('CDN')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cdnPurgesContract = cdnConfigurationOps
    .list()
    .path('/cdn/configurations/{id}/purges')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(
            z.object({
                limit: z.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(cdnPurgesSchema)
    .tags('CDN')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Read-only facts: whether credentials exist and which hosts ingress publishes. */
export const cdnStatusContract = cdnConfigurationOps
    .read()
    .path('/cdn/status')
    .input(z.object({}))
    .output(cdnStatusSchema)
    .tags('CDN')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cdnContract = oc.meta(openapi({ tags: ['CDN'] })).router({
    list: cdnConfigurationListContract,
    get: cdnConfigurationGetContract,
    create: cdnConfigurationCreateContract,
    update: cdnConfigurationUpdateContract,
    delete: cdnConfigurationDeleteContract,
    purge: cdnPurgeContract,
    purges: cdnPurgesContract,
    status: cdnStatusContract,
})

export type CdnContract = typeof cdnContract
