import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Edge functions, served by the runtime.
 *
 * An edge function is a deployable unit outside the container path: a runtime,
 * a route/domain from the existing ingress, a versioned source and environment
 * REFERENCES. The runtime owns the definition, the version snapshots and the
 * deploy/rollback ledger.
 *
 * ── A REFUSAL IS A RESULT, NOT AN ERROR ────────────────────────────────────
 * The edge provider may be absent. `deploy` and `rollback` return a typed
 * outcome (`deployed`, `refused`, `failed`) with a reason code; they never throw
 * for a missing provider and never pretend a deploy happened. The screen reads
 * `outcome` to decide what to say, and the deployment ledger keeps every
 * attempt.
 */

export const edgeFunctionRuntimeSchema = z.enum([
    'javascript',
    'wasm',
    'container',
])
export type EdgeFunctionRuntime = z.output<typeof edgeFunctionRuntimeSchema>

export const edgeFunctionSourceKindSchema = z.enum(['inline', 'artifact_ref'])
export type EdgeFunctionSourceKind = z.output<
    typeof edgeFunctionSourceKindSchema
>

export const edgeFunctionDeployActionSchema = z.enum(['deploy', 'rollback'])
export type EdgeFunctionDeployAction = z.output<
    typeof edgeFunctionDeployActionSchema
>

export const edgeFunctionDeploymentOutcomeSchema = z.enum([
    'deployed',
    'refused',
    'failed',
])
export type EdgeFunctionDeploymentOutcome = z.output<
    typeof edgeFunctionDeploymentOutcomeSchema
>

export const edgeFunctionReasonCodeSchema = z.enum([
    'not_configured',
    'provider_unreachable',
    'provider_rejected',
    'invalid_response',
    'invalid_target',
])
export type EdgeFunctionReasonCode = z.output<
    typeof edgeFunctionReasonCodeSchema
>

/** A NAME and a reference. The value is resolved by the provider, never here. */
export const edgeFunctionEnvRefSchema = z.object({
    key: z
        .string()
        .trim()
        .min(1)
        .max(120)
        .regex(
            /^[A-Za-z_][A-Za-z0-9_]*$/,
            'Use letters, digits and underscores; start with a letter or underscore'
        ),
    secretRef: z.string().trim().min(1).max(512).nullable().default(null),
})
export type EdgeFunctionEnvRef = z.output<typeof edgeFunctionEnvRefSchema>

/**
 * A hostname: lowercase, no scheme, no port, no path. It must already be served
 * by an ingress publication; this contract never creates one.
 */
export const edgeFunctionDomainSchema = z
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
                'Enter a lowercase hostname such as api.example.com'
            )
    )

export const edgeFunctionRouteSchema = z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .refine((value) => value.startsWith('/'), {
        message: 'The route must start with /',
    })
    .refine((value) => !/\s/.test(value), {
        message: 'The route may not contain whitespace',
    })

export const edgeFunctionSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid(),
    serviceId: z.uuid().nullable(),
    name: z.string(),
    slug: z.string(),
    runtime: edgeFunctionRuntimeSchema,
    route: z.string(),
    domain: z.string(),
    sourceKind: edgeFunctionSourceKindSchema,
    source: z.string(),
    /** Environment variable NAMES and secret REFERENCES; never a value. */
    envRefs: z.array(edgeFunctionEnvRefSchema),
    version: z.number().int().positive(),
    deployedVersion: z.number().int().positive().nullable(),
    deployedAt: z.string().nullable(),
    rowVersion: z.number().int().positive(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type EdgeFunction = z.output<typeof edgeFunctionSchema>

export const edgeFunctionVersionSchema = z.object({
    id: z.uuid(),
    functionId: z.uuid(),
    version: z.number().int().positive(),
    runtime: edgeFunctionRuntimeSchema,
    route: z.string(),
    domain: z.string(),
    sourceKind: edgeFunctionSourceKindSchema,
    source: z.string(),
    envRefs: z.array(edgeFunctionEnvRefSchema),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
})
export type EdgeFunctionVersion = z.output<typeof edgeFunctionVersionSchema>

export const edgeFunctionDeploymentSchema = z.object({
    id: z.uuid(),
    functionId: z.uuid(),
    version: z.number().int().positive(),
    action: edgeFunctionDeployActionSchema,
    outcome: edgeFunctionDeploymentOutcomeSchema,
    reasonCode: edgeFunctionReasonCodeSchema.nullable(),
    detail: z.record(z.string(), z.unknown()),
    actor: z.string().nullable(),
    createdAt: z.string(),
})
export type EdgeFunctionDeployment = z.output<
    typeof edgeFunctionDeploymentSchema
>

export const edgeFunctionDeploymentResultSchema = z.object({
    action: edgeFunctionDeployActionSchema,
    outcome: edgeFunctionDeploymentOutcomeSchema,
    reasonCode: edgeFunctionReasonCodeSchema.nullable(),
    detail: z.record(z.string(), z.unknown()),
    /** The version this attempt sent. */
    version: z.number().int().positive(),
    /** The version the provider has confirmed after this attempt. */
    deployedVersion: z.number().int().positive().nullable(),
    deploymentId: z.uuid(),
})
export type EdgeFunctionDeploymentResult = z.output<
    typeof edgeFunctionDeploymentResultSchema
>

export const edgeFunctionListSchema = z.object({
    data: z.array(edgeFunctionSchema),
    generatedAt: z.string(),
})
export type EdgeFunctionList = z.output<typeof edgeFunctionListSchema>

export const edgeFunctionVersionsSchema = z.object({
    data: z.array(edgeFunctionVersionSchema),
})
export type EdgeFunctionVersions = z.output<typeof edgeFunctionVersionsSchema>

export const edgeFunctionDeploymentsSchema = z.object({
    data: z.array(edgeFunctionDeploymentSchema),
})
export type EdgeFunctionDeployments = z.output<
    typeof edgeFunctionDeploymentsSchema
>

export const edgeFunctionCreateBodySchema = z.object({
    projectId: z.uuid(),
    serviceId: z.uuid().nullable().optional(),
    name: z.string().trim().min(1).max(120),
    slug: z
        .string()
        .trim()
        .min(1)
        .max(63)
        .regex(
            /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/,
            'Use lowercase letters, digits and dashes'
        ),
    runtime: edgeFunctionRuntimeSchema,
    route: edgeFunctionRouteSchema,
    domain: edgeFunctionDomainSchema,
    sourceKind: edgeFunctionSourceKindSchema.default('inline'),
    source: z.string().min(1).max(512_000),
    envRefs: z.array(edgeFunctionEnvRefSchema).max(200).default([]),
})
export type EdgeFunctionCreateBody = z.output<
    typeof edgeFunctionCreateBodySchema
>

/**
 * Only the fields the caller changed. `projectId`/`slug` are immutable: moving a
 * function between projects or renaming its public slug is a new function.
 */
export const edgeFunctionUpdateBodySchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    runtime: edgeFunctionRuntimeSchema.optional(),
    route: edgeFunctionRouteSchema.optional(),
    domain: edgeFunctionDomainSchema.optional(),
    sourceKind: edgeFunctionSourceKindSchema.optional(),
    source: z.string().min(1).max(512_000).optional(),
    envRefs: z.array(edgeFunctionEnvRefSchema).max(200).optional(),
    expectedRowVersion: z.number().int().min(1),
})
export type EdgeFunctionUpdateBody = z.output<
    typeof edgeFunctionUpdateBodySchema
>

export const edgeFunctionRollbackBodySchema = z.object({
    /** A version that was previously confirmed deployed. */
    version: z.number().int().min(1),
})
export type EdgeFunctionRollbackBody = z.output<
    typeof edgeFunctionRollbackBodySchema
>

const edgeFunctionOps = standard.zod(edgeFunctionSchema, 'edgeFunction')

export const edgeFunctionListContract = edgeFunctionOps
    .list()
    .path('/edge-functions')
    .input((b) =>
        b.query(
            z.object({
                projectId: z.uuid().optional(),
                serviceId: z.uuid().optional(),
                limit: z.number().int().min(1).max(200).default(100),
            })
        )
    )
    .output(edgeFunctionListSchema)
    .tags('Edge functions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const edgeFunctionGetContract = edgeFunctionOps
    .read()
    .path('/edge-functions/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(edgeFunctionSchema)
    .tags('Edge functions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const edgeFunctionCreateContract = edgeFunctionOps
    .create()
    .path('/edge-functions')
    .input((b) => b.body(edgeFunctionCreateBodySchema))
    .output(edgeFunctionSchema)
    .tags('Edge functions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const edgeFunctionUpdateContract = edgeFunctionOps
    .patch()
    .path('/edge-functions/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(edgeFunctionUpdateBodySchema)
    )
    .output(edgeFunctionSchema)
    .tags('Edge functions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const edgeFunctionDeleteContract = edgeFunctionOps
    .delete()
    .path('/edge-functions/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('Edge functions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const edgeFunctionVersionsContract = edgeFunctionOps
    .read()
    .path('/edge-functions/{id}/versions')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(edgeFunctionVersionsSchema)
    .tags('Edge functions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Deploy the CURRENT version. A missing provider is a `refused` result, not a
 * thrown 5xx: the caller must render "not sent", and the ledger keeps the row.
 */
export const edgeFunctionDeployContract = edgeFunctionOps
    .create()
    .path('/edge-functions/{id}/deploy')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(z.object({}).optional())
    )
    .output(edgeFunctionDeploymentResultSchema)
    .tags('Edge functions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Re-send a previously deployed version. The target is validated before the provider is called. */
export const edgeFunctionRollbackContract = edgeFunctionOps
    .create()
    .path('/edge-functions/{id}/rollback')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(edgeFunctionRollbackBodySchema)
    )
    .output(edgeFunctionDeploymentResultSchema)
    .tags('Edge functions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const edgeFunctionDeploymentsContract = edgeFunctionOps
    .list()
    .path('/edge-functions/{id}/deployments')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(
            z.object({
                limit: z.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(edgeFunctionDeploymentsSchema)
    .tags('Edge functions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const edgeFunctionContract = oc
    .meta(openapi({ tags: ['Edge functions'] }))
    .router({
        list: edgeFunctionListContract,
        get: edgeFunctionGetContract,
        create: edgeFunctionCreateContract,
        update: edgeFunctionUpdateContract,
        delete: edgeFunctionDeleteContract,
        versions: edgeFunctionVersionsContract,
        deploy: edgeFunctionDeployContract,
        rollback: edgeFunctionRollbackContract,
        deployments: edgeFunctionDeploymentsContract,
    })

export type EdgeFunctionContract = typeof edgeFunctionContract
