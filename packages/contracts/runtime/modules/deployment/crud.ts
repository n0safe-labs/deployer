import z from 'zod/v4'

import {
    RUNTIME_RUNNER_KINDS,
    deploymentSchema,
    deploymentStatusSchema,
    deploymentEnvironmentSchema,
    deploymentLogSchema,
    deploymentRollbackSchema,
    runtimeRunnerOptionsSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const deploymentOps = standard.zod(deploymentSchema, 'deployment')

// ─── findById ────────────────────────────────────────────────────────────────

export const deploymentFindByIdContract = deploymentOps
    .read()
    .output((b) => b.entitySchema.nullable())
    .errors((e) => [
        // 404 when the deployment doesn't exist (or is inaccessible).
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── delete ──────────────────────────────────────────────────────────────────

export const deploymentDeleteContract = deploymentOps
    .delete()
    .errors((e) => [
        // 404 for unknown id; 409 when the deployment is still running.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── trigger ─────────────────────────────────────────────────────────────────

/**
 * Deployment trigger SOURCE — discriminated union on `sourceType`.
 * Every source kind carries exactly its own fields; no loose flat object.
 */
export const githubTriggerSourceSchema = z
    .object({
        sourceType: z.literal('github'),
        repositoryUrl: z.string().min(1),
        branch: z.string().min(1).optional(),
        commitSha: z.string().min(1).optional(),
        pullRequestNumber: z.number().int().positive().optional(),
        /**
         * DEPLOY-106: the pull request's head lives in a fork (provenance from the
         * verified webhook, not a client claim). A fork preview builds only when the
         * project opted in, and never receives the service's environment.
         */
        isFork: z.boolean().optional(),
    })
    .strict()

export const uploadTriggerSourceSchema = z
    .object({
        sourceType: z.literal('upload'),
        uploadId: z.string().min(1),
        uploadPath: z.string().min(1).optional(),
        fileName: z.string().min(1).optional(),
        fileSize: z.number().optional(),
        customData: z.record(z.string(), z.unknown()).optional(),
    })
    .strict()

export const gitlabTriggerSourceSchema = z
    .object({
        sourceType: z.literal('gitlab'),
        repositoryUrl: z.string().min(1),
        branch: z.string().min(1).optional(),
        commitSha: z.string().min(1).optional(),
        mergeRequestIid: z.number().int().positive().optional(),
    })
    .strict()

export const giteaTriggerSourceSchema = z
    .object({
        sourceType: z.literal('gitea'),
        repositoryUrl: z.string().min(1),
        branch: z.string().min(1).optional(),
        commitSha: z.string().min(1).optional(),
        /** Gitea pull request number; the checkout targets `refs/pull/<n>/head`. */
        pullRequestNumber: z.number().int().positive().optional(),
        /** Provenance from the verified webhook; a fork preview builds only with opt-in. */
        isFork: z.boolean().optional(),
    })
    .strict()

export const bitbucketTriggerSourceSchema = z
    .object({
        sourceType: z.literal('bitbucket'),
        repositoryUrl: z.string().min(1),
        branch: z.string().min(1).optional(),
        commitSha: z.string().min(1).optional(),
        /** Bitbucket pull request id; the checkout targets `refs/pull-requests/<id>/from`. */
        pullRequestId: z.number().int().positive().optional(),
    })
    .strict()

export const customTriggerSourceSchema = z
    .object({
        sourceType: z.literal('custom'),
        customData: z.record(z.string(), z.unknown()).optional(),
    })
    .strict()

export const deploymentTriggerSourceSchema = z.discriminatedUnion(
    'sourceType',
    [
        githubTriggerSourceSchema,
        gitlabTriggerSourceSchema,
        giteaTriggerSourceSchema,
        bitbucketTriggerSourceSchema,
        uploadTriggerSourceSchema,
        customTriggerSourceSchema,
    ]
)
export type DeploymentTriggerSource = z.infer<
    typeof deploymentTriggerSourceSchema
>

export const deploymentTriggerInputSchema = z.object({
    serviceId: z.uuid(),
    /**
     * DEPLOY-007: which environment to deploy to — a project environment's id,
     * slug or free-form name (`qa`, `feature-x`, `production`, …). Resolved
     * against the service's project when the trigger runs; an unknown one is a
     * typed 404, never a silent fallback.
     *
     * Omitted is NOT "production": a trigger must name its target here or in
     * `environmentId`. The runtime rejects a request that names neither with a
     * typed 400 instead of inventing one.
     */
    environment: deploymentEnvironmentSchema.optional(),
    /**
     * The picker resolves an environment's `id`, not its name: two projects can
     * name an environment the same, and a rename must not retarget the run. The
     * id wins when both are supplied; `environment` stays for webhooks and
     * callers that only ever had a slug.
     */
    environmentId: z.uuid().optional(),
    /**
     * DEPLOY-002: the deployment is resolved from the SAVED service. `source` is now
     * optional and, when present, only names a dynamic ref (branch, commit, PR, upload
     * id) — repository URL, builder, runner, port, health check, start command,
     * resources and volumes come from the service row.
     */
    source: deploymentTriggerSourceSchema.optional(),
    /**
     * @deprecated Ignored since DEPLOY-002: execution is resolved server-side from
     * `services.builder_id`/`builder_config`. Kept accepted for existing callers.
     */
    execution: z
        .object({
            builder: z
                .enum([
                    'dockerfile',
                    'docker_compose',
                    'nixpacks',
                    'buildpack',
                    'railpack',
                    'external',
                ])
                .optional(),
            /**
             * The runner vocabularies are the SAME list the runner registry dispatches
             * on (`RUNTIME_RUNNER_KINDS`). Spelling them again is how `swarm` (the
             * platform default on a swarm cluster) and `static` silently became
             * unrepresentable here while the code accepted them.
             */
            runner: z.enum(RUNTIME_RUNNER_KINDS).optional(),
            runtimeRunnerOptions: runtimeRunnerOptionsSchema.optional(),
            customCommands: z
                .object({
                    cli: z
                        .object({
                            node: z.boolean().optional(),
                            bun: z.boolean().optional(),
                            npm: z.boolean().optional(),
                            pnpm: z.boolean().optional(),
                            yarn: z.boolean().optional(),
                        })
                        .optional(),
                    buildCommand: z.string().min(1).optional(),
                    runCommand: z.string().min(1).optional(),
                })
                .optional(),
            healthChecks: z
                .object({
                    build: z
                        .object({
                            maxRetries: z.number().int().positive().optional(),
                            retryIntervalMs: z
                                .number()
                                .int()
                                .positive()
                                .optional(),
                        })
                        .optional(),
                    deploy: z
                        .object({
                            maxRetries: z.number().int().positive().optional(),
                            retryIntervalMs: z
                                .number()
                                .int()
                                .positive()
                                .optional(),
                        })
                        .optional(),
                    runtime: z
                        .object({
                            maxRetries: z.number().int().positive().optional(),
                            retryIntervalMs: z
                                .number()
                                .int()
                                .positive()
                                .optional(),
                        })
                        .optional(),
                })
                .optional(),
        })
        .optional(),
})
export type DeploymentTriggerInput = z.infer<
    typeof deploymentTriggerInputSchema
>

export const deploymentTriggerOutputSchema = z.object({
    deploymentId: z.uuid(),
    status: deploymentStatusSchema,
    message: z.string(),
})

const deploymentTriggerOps = standard.zod(
    deploymentTriggerOutputSchema,
    'deploymentTrigger'
)

/**
 * The same trigger, called by a peer SERVICE (the fleet dispatching a branch preview) with a
 * signed system-actor claim instead of a user session. Registered before any `/:param` route.
 */
export const deploymentTriggerAsSystemContract = deploymentTriggerOps
    .create()
    .path('/trigger-as-system')
    .input((b) => b.body(deploymentTriggerInputSchema))
    .output(deploymentTriggerOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentTriggerContract = deploymentTriggerOps
    .create()
    .path('/trigger')
    .input((b) => b.body(deploymentTriggerInputSchema))
    .output(deploymentTriggerOutputSchema)
    .errors((e) => [
        // Service/env not found, invalid source, quota/approval gates.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── trigger from event (peer service → runtime, no user session) ────────────

/**
 * A provider event (a webhook) offered to the trigger registry.
 *
 * Callable only with a system-actor claim signed by a peer service, never with a user
 * session: the caller has already authenticated the event itself (webhook signature).
 */
export const deploymentTriggerFromEventInputSchema = z.object({
    provider: z.string().min(1),
    eventName: z.string().min(1),
    deliveryId: z.string().min(1).nullable().optional(),
    payload: z.unknown(),
})
export type DeploymentTriggerFromEventInput = z.infer<
    typeof deploymentTriggerFromEventInputSchema
>

export const deploymentTriggerFromEventOutputSchema = z.object({
    /** True when a deployment was queued. */
    dispatched: z.boolean(),
    /** The source that claimed the event, or null when none did. */
    sourceId: z.string().nullable(),
    deploymentId: z.uuid().nullable(),
    /** Why nothing was queued (no source, not deployable), null when dispatched. */
    reason: z.string().nullable(),
})

const deploymentTriggerFromEventOps = standard.zod(
    deploymentTriggerFromEventOutputSchema,
    'deploymentTriggerFromEvent'
)

export const deploymentTriggerFromEventContract = deploymentTriggerFromEventOps
    .create()
    .path('/trigger-event')
    .input((b) => b.body(deploymentTriggerFromEventInputSchema))
    .output(deploymentTriggerFromEventOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── upload bundle ────────────────────────────────────────────────────────────

export const deploymentUploadBundleOutputSchema = z.object({
    uploadId: z.string().min(1),
    uploadPath: z.string().min(1),
    fileName: z.string().min(1),
    fileSize: z.number().int().nonnegative(),
    mimeType: z.string().min(1),
})

const deploymentUploadBundleOps = standard.zod(
    deploymentUploadBundleOutputSchema,
    'deploymentUploadBundle'
)

export const deploymentUploadBundleContract = deploymentUploadBundleOps
    .create()
    .path('/upload-bundle')
    .input((b) =>
        b.body(
            z.object({
                file: z.file(),
                fileName: z.string().min(1).optional(),
                /**
                 * DEPLOY-032: when supplied, the upload is authorised against the
                 * target service's deploy role. The path is always server-owned.
                 */
                serviceId: z.uuid().optional(),
            })
        )
    )
    .output(deploymentUploadBundleOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── cancel ──────────────────────────────────────────────────────────────────

export const deploymentCancelOutputSchema = z.object({
    success: z.boolean(),
    message: z.string(),
    deploymentId: z.uuid(),
    cancelledAt: z.date(),
})

const deploymentCancelOps = standard.zod(
    deploymentCancelOutputSchema,
    'deploymentCancel'
)

export const deploymentCancelContract = deploymentCancelOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/cancel`)
            .body(z.object({ reason: z.string().optional() }))
    )
    .output(deploymentCancelOutputSchema)
    .errors((e) => [
        // 404 for unknown id; 409 when the deployment already finished.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── rollback ────────────────────────────────────────────────────────────────

export const deploymentRollbackOutputSchema = z.object({
    rollbackDeploymentId: z.uuid(),
    message: z.string(),
})

const deploymentRollbackOps = standard.zod(
    deploymentRollbackOutputSchema,
    'deploymentRollback'
)

export const deploymentRollbackContract = deploymentRollbackOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/rollback`)
            .body(
                z.object({
                    targetDeploymentId: z.uuid(),
                    reason: z.string().optional(),
                })
            )
    )
    .output(deploymentRollbackOutputSchema)
    .errors((e) => [
        // 404 for unknown ids; 409 when rollback isn't allowed from this state.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── promote ─────────────────────────────────────────────────────────────────

export const deploymentPromoteOutputSchema = z.object({
    deploymentId: z.uuid(),
    /** `awaiting_approval` when the target environment needs an approval first. */
    status: deploymentStatusSchema,
    message: z.string(),
})

const deploymentPromoteOps = standard.zod(
    deploymentPromoteOutputSchema,
    'deploymentPromote'
)

/** Replay a successful deployment's artifact into another environment of the same service. */
export const deploymentPromoteContract = deploymentPromoteOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/promote`)
            .body(
                z.object({
                    environmentId: z.uuid(),
                    reason: z.string().max(500).optional(),
                })
            )
    )
    .output(deploymentPromoteOutputSchema)
    .errors((e) => [
        // 404 for an unknown deployment or environment; 409 when the source is not promotable.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── getLogs ─────────────────────────────────────────────────────────────────

export const deploymentGetLogsOutputSchema = z.object({
    logs: z.array(deploymentLogSchema),
    total: z.number().int(),
    hasMore: z.boolean(),
    retrySummary: z
        .object({
            scope: z.literal('deployment'),
            build: z.object({
                retryEvents: z.number().int().min(0),
            }),
            deploy: z.object({
                retryEvents: z.number().int().min(0),
            }),
            totalRetryEvents: z.number().int().min(0),
        })
        .optional(),
})

const deploymentGetLogsOps = standard.zod(
    deploymentGetLogsOutputSchema,
    'deploymentGetLogs'
)

export const deploymentGetLogsContract = deploymentGetLogsOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/logs`)
            .query(
                z.object({
                    limit: z.coerce.number().int().min(1).max(500).default(100),
                    offset: z.coerce.number().int().min(0).default(0),
                    // Tail window: the NEWEST `limit` lines, ignoring `offset`.
                    // Without it a long build opens on its first page and the tail
                    // the operator cares about is only reachable by paging forward.
                    // Parsed from a boolean OR its query-string form: a bare
                    // `z.coerce.boolean()` reads "false" as `true`.
                    tail: z
                        .union([z.boolean(), z.enum(['true', 'false'])])
                        .default(false)
                        .transform(
                            (value) => value === true || value === 'true'
                        ),
                    level: deploymentLogSchema.shape.level.optional(),
                    phase: z.string().min(1).max(128).optional(),
                    step: z.string().min(1).max(128).optional(),
                    includeRetrySummary: z.coerce.boolean().default(false),
                })
            )
    )
    .output(deploymentGetLogsOutputSchema)
    .errors((e) => [
        // 404 for unknown deployment id.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── downloadLogs ────────────────────────────────────────────────────────────

/**
 * DEPLOY-055: the whole log as a file, bounded by the download size limit.
 *
 * JSON (not a raw `text/plain` body) because every other procedure in this contract is typed
 * JSON-RPC; the client writes `content` to `filename`. `truncated` is the marker the UI shows so a
 * cut file never reads as a complete build.
 */
export const deploymentDownloadLogsOutputSchema = z.object({
    filename: z.string().min(1),
    contentType: z.literal('text/plain; charset=utf-8'),
    content: z.string(),
    truncated: z.boolean(),
})

const deploymentDownloadLogsOps = standard.zod(
    deploymentDownloadLogsOutputSchema,
    'deploymentDownloadLogs'
)

export const deploymentDownloadLogsContract = deploymentDownloadLogsOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/logs/download`)
            .query(
                z.object({
                    level: deploymentLogSchema.shape.level.optional(),
                    phase: z.string().min(1).max(128).optional(),
                    step: z.string().min(1).max(128).optional(),
                })
            )
    )
    .output(deploymentDownloadLogsOutputSchema)
    .errors((e) => [
        // 404 for unknown id.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── retry ───────────────────────────────────────────────────────────────────

export const deploymentRetryOutputSchema = z.object({
    retryDeploymentId: z.uuid(),
    message: z.string(),
})

const deploymentRetryOps = standard.zod(
    deploymentRetryOutputSchema,
    'deploymentRetry'
)

export const deploymentRetryContract = deploymentRetryOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/retry`)
            // Retry needs nothing beyond the id: it re-runs THIS deployment and
            // returns the id of the new one. Declaring the (empty) body is not
            // cosmetic — without it the input type is seeded from the OUTPUT
            // schema, so callers were told to supply `retryDeploymentId` and
            // `message`: the id of the deployment the call is about to create,
            // and its own success message. That is unsatisfiable, and it is why
            // every caller bypassed the type with `as any`.
            .body(z.object({}))
    )
    .output(deploymentRetryOutputSchema)
    .errors((e) => [
        // 404 for unknown id; 409 when retry isn't allowed from this state.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── scale ───────────────────────────────────────────────────────────────────

export const deploymentScaleOutputSchema = z.object({
    serviceId: z.uuid(),
    serviceName: z.string(),
    /** Requested replica count (the swarm service's desired state). */
    replicas: z.number().int().min(0),
    /** Tasks the engine reports as running right after the scale call. */
    runningReplicas: z.number().int().min(0),
    message: z.string(),
    /** False when the scale succeeded but its audit row did not (said, never disguised). */
    auditRecorded: z.boolean(),
})
export type DeploymentScaleOutput = z.infer<typeof deploymentScaleOutputSchema>

const deploymentScaleOps = standard.zod(
    deploymentScaleOutputSchema,
    'deploymentScale'
)

/**
 * Manual replica scaling (FEAT-034). The service id is the unit: a deployment is one
 * attempt, the running swarm service is what carries N replicas across deployments.
 */
export const deploymentScaleContract = deploymentScaleOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('serviceId', z.uuid())}/scale`)
            .body(
                z.object({
                    replicas: z.number().int().min(0).max(100),
                })
            )
    )
    .output(deploymentScaleOutputSchema)
    .errors((e) => [
        // 404 service not found, 409 no live swarm service or not scalable.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── orphan reconciliation ───────────────────────────────────────────────────

export const deploymentReconcileOrphansOutputSchema = z.object({
    dryRun: z.boolean(),
    /** Managed containers whose deployment row no longer exists. */
    orphanedContainers: z.array(z.string()),
    /** Managed swarm services whose deployment row no longer exists. */
    orphanedServices: z.array(z.string()),
    /** Names actually removed (empty in dry-run mode). */
    removed: z.array(z.string()),
})
export type DeploymentReconcileOrphansOutput = z.infer<
    typeof deploymentReconcileOrphansOutputSchema
>

const deploymentReconcileOrphansOps = standard.zod(
    deploymentReconcileOrphansOutputSchema,
    'deploymentReconcileOrphans'
)

/** FEAT-052: remove managed containers/services no deployment row claims. */
export const deploymentReconcileOrphansContract = deploymentReconcileOrphansOps
    .create()
    .path('/reconcile-orphans')
    .input((b) => b.body(z.object({ dryRun: z.boolean().default(true) })))
    .output(deploymentReconcileOrphansOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── health probe ────────────────────────────────────────────────────────────

/**
 * The last observed answer of a deployment's recorded health URL (`36 §4.5`).
 *
 * `refused` is separate from `ok:false` on purpose: "the egress policy would not
 * reach this address" and "the address answered 500" are different facts, and only
 * one of them is the operator's to fix.
 */
export const deploymentHealthProbeSchema = z.object({
    /** The recorded `healthCheckUrl`, or null when the deployment has none. */
    url: z.string().nullable(),
    ok: z.boolean(),
    statusCode: z.number().int().nullable(),
    /** ISO 8601, server clock. */
    checkedAt: z.string(),
    /** A category, never a transport dump or an internal address (egress policy). */
    error: z.string().nullable(),
    refused: z.boolean(),
})
export type DeploymentHealthProbe = z.infer<typeof deploymentHealthProbeSchema>

const deploymentProbeOps = standard.zod(
    deploymentHealthProbeSchema,
    'deploymentHealthProbe'
)

/**
 * Re-probe the deployment's recorded health URL, server-side.
 *
 * The URL is user-influenced, so the request goes through `EgressService`'s
 * user-supplied policy: public targets only in production, private ranges only when
 * the operator set `DEPLOYER_ALLOW_PRIVATE_PROBES`, loopback/link-local/metadata
 * never. The result is stored on the deployment (`metadata.healthProbe`) so the
 * release record can show the last observation without probing again.
 */
export const deploymentProbeHealthContract = deploymentProbeOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/probe-health`)
            .body(z.object({}))
    )
    .output(deploymentHealthProbeSchema)
    .errors((e) => [
        // 404 for an unknown deployment id.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── rollback history ────────────────────────────────────────────────────────

export const deploymentRollbackHistoryOutputSchema = z.object({
    rollbacks: z.array(deploymentRollbackSchema),
})

const deploymentRollbackHistoryOps = standard.zod(
    deploymentRollbackHistoryOutputSchema,
    'deploymentRollbackHistory'
)

export const deploymentGetRollbackHistoryContract = deploymentRollbackHistoryOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/rollbacks`))
    .output(deploymentRollbackHistoryOutputSchema)
    .errors((e) => [
        // 404 for unknown deployment id.
        ...standardDomainErrorContracts(e),
    ])
    .build()
