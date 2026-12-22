import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export {
    CDN_FEATURE,
    CDN_FEATURE_SCOPES,
    CDN_PROCEDURE_REGISTRY_ADDITIONS,
    CDN_READ_SCOPE,
    CDN_WRITE_SCOPE,
} from './registry'

export const runtimeCdnPurgeKindSchema = z.enum([
    'all',
    'urls',
    'tags',
    'prefix',
])

export type RuntimeCdnPurgeKind = z.infer<typeof runtimeCdnPurgeKindSchema>

export const runtimeCdnPurgeStatusSchema = z.enum([
    'pending',
    'succeeded',
    'partial',
    'failed',
    'refused',
])

export type RuntimeCdnPurgeStatus = z.infer<typeof runtimeCdnPurgeStatusSchema>

const runtimeCdnPurgeUrlSchema = z.string().min(1).max(2048)
const runtimeCdnPurgeTagSchema = z.string().min(1).max(200)
const runtimeCdnPurgePrefixSchema = z
    .string()
    .min(1)
    .max(2048)
    .regex(/^\//, 'prefix must start with /')

export const runtimeCdnPurgeTargetsSchema = z.object({
    urls: z.array(runtimeCdnPurgeUrlSchema).max(100).optional(),
    tags: z.array(runtimeCdnPurgeTagSchema).max(100).optional(),
    prefixes: z.array(runtimeCdnPurgePrefixSchema).max(100).optional(),
})

export type RuntimeCdnPurgeTargets = z.infer<
    typeof runtimeCdnPurgeTargetsSchema
>

export const runtimeCdnPurgeHostResultSchema = z.object({
    host: z.string(),
    configId: z.uuid().nullable(),
    provider: z.string().nullable(),
    status: z.enum(['purged', 'failed', 'refused']),
    reasonCode: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()),
})

export type RuntimeCdnPurgeHostResult = z.infer<
    typeof runtimeCdnPurgeHostResultSchema
>

export const runtimeCdnPurgeRefusalSchema = z.object({
    code: z.string(),
    dependency: z.string(),
    manualPath: z.string(),
    message: z.string(),
})

export type RuntimeCdnPurgeRefusal = z.infer<
    typeof runtimeCdnPurgeRefusalSchema
>

export const runtimeCdnPurgeRequestSchema = z.object({
    id: z.uuid(),
    kind: runtimeCdnPurgeKindSchema,
    targets: runtimeCdnPurgeTargetsSchema,
    hosts: z.array(z.string()),
    configIds: z.array(z.uuid()),
    status: runtimeCdnPurgeStatusSchema,
    hostResults: z.array(runtimeCdnPurgeHostResultSchema),
    refusal: runtimeCdnPurgeRefusalSchema.nullable(),
    idempotencyKey: z.string().nullable(),
    requestFingerprint: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
})

export type RuntimeCdnPurgeRequest = z.infer<
    typeof runtimeCdnPurgeRequestSchema
>

export const runtimeCdnPurgeCreateInputSchema = z
    .object({
        kind: runtimeCdnPurgeKindSchema,
        urls: z.array(runtimeCdnPurgeUrlSchema).max(100).optional(),
        tags: z.array(runtimeCdnPurgeTagSchema).max(100).optional(),
        prefixes: z.array(runtimeCdnPurgePrefixSchema).max(100).optional(),
        dryRun: z.boolean().default(false),
    })
    .strict()
    .superRefine((value, context) => {
        if (value.kind === 'all') {
            if (
                value.urls !== undefined ||
                value.tags !== undefined ||
                value.prefixes !== undefined
            ) {
                context.addIssue({
                    code: 'custom',
                    message: 'kind all does not accept purge targets',
                    path: ['kind'],
                })
            }
            return
        }
        if (value.kind === 'urls') {
            if (value.urls === undefined || value.urls.length === 0) {
                context.addIssue({
                    code: 'custom',
                    message: 'kind urls requires at least one url',
                    path: ['urls'],
                })
            }
            if (value.tags !== undefined || value.prefixes !== undefined) {
                context.addIssue({
                    code: 'custom',
                    message: 'kind urls only accepts urls',
                    path: ['urls'],
                })
            }
            return
        }
        if (value.kind === 'tags') {
            if (value.tags === undefined || value.tags.length === 0) {
                context.addIssue({
                    code: 'custom',
                    message: 'kind tags requires at least one tag',
                    path: ['tags'],
                })
            }
            if (value.urls !== undefined || value.prefixes !== undefined) {
                context.addIssue({
                    code: 'custom',
                    message: 'kind tags only accepts tags',
                    path: ['tags'],
                })
            }
            return
        }
        if (value.prefixes === undefined || value.prefixes.length === 0) {
            context.addIssue({
                code: 'custom',
                message: 'kind prefix requires at least one prefix',
                path: ['prefixes'],
            })
        }
        if (value.urls !== undefined || value.tags !== undefined) {
            context.addIssue({
                code: 'custom',
                message: 'kind prefix only accepts prefixes',
                path: ['prefixes'],
            })
        }
    })

export type RuntimeCdnPurgeCreateInput = z.input<
    typeof runtimeCdnPurgeCreateInputSchema
>

export const runtimeCdnPurgePlanSchema = z.object({
    hosts: z.array(z.string()),
    configs: z.array(
        z.object({
            configId: z.uuid(),
            host: z.string(),
            provider: z.string(),
        })
    ),
    providerConfigured: z.boolean(),
    refusal: runtimeCdnPurgeRefusalSchema.nullable(),
})

export type RuntimeCdnPurgePlan = z.infer<typeof runtimeCdnPurgePlanSchema>

export const runtimeCdnPurgeCreateSchema = z.object({
    request: runtimeCdnPurgeRequestSchema.nullable(),
    dryRun: z.boolean(),
    plan: runtimeCdnPurgePlanSchema,
})

export type RuntimeCdnPurgeCreate = z.infer<typeof runtimeCdnPurgeCreateSchema>

export const runtimeCdnPurgeListQuerySchema = z.object({
    status: runtimeCdnPurgeStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(1024).optional(),
})

export type RuntimeCdnPurgeListQuery = z.input<
    typeof runtimeCdnPurgeListQuerySchema
>

export const runtimeCdnPurgeListSchema = z.object({
    purges: z.array(runtimeCdnPurgeRequestSchema),
    nextCursor: z.string().nullable(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeCdnPurgeList = z.infer<typeof runtimeCdnPurgeListSchema>

export const runtimeCdnPurgeParamsSchema = z.object({
    purgeId: z.uuid(),
})

export type RuntimeCdnPurgeParams = z.infer<typeof runtimeCdnPurgeParamsSchema>

export const runtimeCdnPurgeCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/cdn/purges',
})
    .input((b) => b.body(runtimeCdnPurgeCreateInputSchema))
    .output(runtimeCdnPurgeCreateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeCdnPurgeListContract = standard
    .zod(runtimeCdnPurgeListSchema, 'runtimeCdnPurgeList')
    .list()
    .path('/v1/cdn/purges')
    .input((b) => b.query(runtimeCdnPurgeListQuerySchema))
    .output(runtimeCdnPurgeListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeCdnPurgeGetContract = standard
    .zod(runtimeCdnPurgeRequestSchema, 'runtimeCdnPurgeRequest')
    .list()
    .path('/v1/cdn/purges/{purgeId}')
    .input((b) => b.params(runtimeCdnPurgeParamsSchema))
    .output(runtimeCdnPurgeRequestSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeCdnContract = oc.router({
    purges: oc.router({
        create: runtimeCdnPurgeCreateContract,
        list: runtimeCdnPurgeListContract,
        get: runtimeCdnPurgeGetContract,
    }),
})

export type RuntimeCdnContract = typeof runtimeCdnContract

export const domainAppCdnPurgeCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/cdn/purges',
})
    .input((b) => b.body(runtimeCdnPurgeCreateInputSchema))
    .output(runtimeCdnPurgeCreateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppCdnPurgeListContract = standard
    .zod(runtimeCdnPurgeListSchema, 'domainAppCdnPurgeList')
    .list()
    .path('/app/v1/runtime/cdn/purges')
    .input((b) => b.query(runtimeCdnPurgeListQuerySchema))
    .output(runtimeCdnPurgeListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppCdnPurgeGetContract = standard
    .zod(runtimeCdnPurgeRequestSchema, 'domainAppCdnPurgeRequest')
    .list()
    .path('/app/v1/runtime/cdn/purges/{purgeId}')
    .input((b) => b.params(runtimeCdnPurgeParamsSchema))
    .output(runtimeCdnPurgeRequestSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
