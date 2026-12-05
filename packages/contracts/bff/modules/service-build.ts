import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Service build — the dashboard's `/services/[serviceId]/build` screen.
 *
 * ── WHAT IS REAL ───────────────────────────────────────────────────────────
 * The service row stores `providerConfig` (`rootPath`, `dockerfilePath`, `watchPaths`,
 * `autoSyncEnabled`), `builderConfig` (`buildArgs`, `startCommand`,
 * `gracefulShutdownSeconds`) and `builderId`. The build history is the runtime's own
 * deployment ledger for the service, so every run below is a row that actually ran.
 *
 * ── WHAT IS NOT REPORTED, AND WHY IT STAYS NULL ────────────────────────────
 * No service or runtime table stores a build timeout, build CPU or build memory. The
 * runtime seeds a build cache from earlier images, but it exposes no cache size and no
 * clear-cache procedure. Those fields are `null`/absent here so the screen says
 * "Not reported" instead of inventing a limit or a size.
 *
 * ── WHY THE HISTORY IS DEPLOYMENTS ─────────────────────────────────────────
 * A build is not a row of its own: the runtime records it on the deployment that
 * triggered it (`buildStartedAt`, `buildCompletedAt`, `sourceConfig.commitSha`). Building
 * a second history table would duplicate the ledger; the BFF derives the run view from
 * the rows that already exist.
 *
 * Every exported symbol is prefixed `serviceBuild…`: `index.ts` re-exports every module
 * with `export *`.
 */

export const serviceBuildIdSchema = z.uuid()

const recordSchema = z.record(z.string(), z.unknown())

// ─── The service row ────────────────────────────────────────────────────────

export const serviceBuildServiceSchema = z.object({
    id: serviceBuildIdSchema,
    name: z.string(),
    projectId: z.uuid(),
    type: z.string(),
    providerId: z.string(),
    /** The runner on record (`manual`, `compose`, …), not the runtime's builder kind. */
    builderId: z.string(),
    port: z.number().int().nullable(),
    /** The repository URL, or the image reference for an image service. */
    sourceUrl: z.string().nullable(),
    branch: z.string().nullable(),
    image: z.string().nullable(),
    providerConfig: recordSchema.nullable(),
    builderConfig: recordSchema.nullable(),
})
export type ServiceBuildService = z.output<typeof serviceBuildServiceSchema>

// ─── Build settings ─────────────────────────────────────────────────────────

export const serviceBuildSettingsSchema = z.object({
    rootDirectory: z.string().nullable(),
    dockerfilePath: z.string().nullable(),
    /** Empty means every push to the tracked branch builds. */
    watchPaths: z.array(z.string()),
    autoDeploy: z.boolean().nullable(),
    /** Stored as a string map; a secret value is write-only and never read back. */
    buildArgs: z.record(z.string(), z.string()),
    startCommand: z.string().nullable(),
    gracefulShutdownSeconds: z.number().nullable(),
    /** No source stores a build timeout or build resources; both stay null. */
    timeoutMinutes: z.number().nullable(),
    buildCpu: z.number().nullable(),
    buildMemoryMiB: z.number().nullable(),
})
export type ServiceBuildSettings = z.output<typeof serviceBuildSettingsSchema>

// ─── Deployment rules ───────────────────────────────────────────────────────

export const serviceBuildTriggerSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    event: z.enum(['push', 'pull_request', 'tag']),
    action: z.enum(['deploy', 'preview', 'skip']),
    enabled: z.boolean(),
    priority: z.number().int(),
    branchPattern: z.string().nullable(),
    tagPattern: z.string().nullable(),
    /** The rule's include globs, kept separate from the service's own watch list. */
    watchPaths: z.array(z.string()),
    bypassCache: z.boolean(),
})
export type ServiceBuildTrigger = z.output<typeof serviceBuildTriggerSchema>

/** The one source this screen reads besides the service row. */
export const serviceBuildOverviewSourceSchema = z.enum(['triggers'])
export type ServiceBuildOverviewSource = z.output<
    typeof serviceBuildOverviewSourceSchema
>

export const serviceBuildOverviewSchema = z.object({
    service: serviceBuildServiceSchema,
    build: serviceBuildSettingsSchema,
    /** Empty when the project service refused or did not answer; `notChecked` names it. */
    triggers: z.array(serviceBuildTriggerSchema),
    notChecked: z.array(serviceBuildOverviewSourceSchema),
    denied: z.array(serviceBuildOverviewSourceSchema),
})
export type ServiceBuildOverview = z.output<typeof serviceBuildOverviewSchema>

// ─── Build / release runs ───────────────────────────────────────────────────

export const serviceBuildRunStatusSchema = z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'canceled',
])
export type ServiceBuildRunStatus = z.output<
    typeof serviceBuildRunStatusSchema
>

export const serviceBuildRunSourceSchema = z.enum([
    'github',
    'gitlab',
    'gitea',
    'bitbucket',
    'git',
    'upload',
    'custom',
])
export type ServiceBuildRunSource = z.output<
    typeof serviceBuildRunSourceSchema
>

export const serviceBuildRunSchema = z.object({
    /** The deployment row id: the run the runtime actually recorded. */
    id: z.uuid(),
    status: serviceBuildRunStatusSchema,
    commit: z.string().nullable(),
    branch: z.string().nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    /** The build phase when it recorded one, otherwise the whole deployment. */
    durationMs: z.number().nullable(),
    source: serviceBuildRunSourceSchema.nullable(),
    triggeredBy: z.string().nullable(),
})
export type ServiceBuildRun = z.output<typeof serviceBuildRunSchema>

export const serviceBuildRunsQuerySchema = z.object({
    limit: z.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
})

export const serviceBuildRunsSchema = z.object({
    runs: z.array(serviceBuildRunSchema),
    nextCursor: z.string().nullable(),
})
export type ServiceBuildRuns = z.output<typeof serviceBuildRunsSchema>

// ─── Save ───────────────────────────────────────────────────────────────────

/**
 * The editable half of the build screen. The BFF maps it onto the stored configs:
 * `rootDirectory`/`dockerfilePath`/`watchPaths`/`autoDeploy` into `providerConfig`, and
 * `buildArgs` into `builderConfig`. The owner merges and validates the result.
 */
export const serviceBuildSaveInputSchema = z.object({
    rootDirectory: z.string().max(300).optional(),
    dockerfilePath: z.string().max(300).optional(),
    watchPaths: z.array(z.string().min(1)).max(50).optional(),
    autoDeploy: z.boolean().optional(),
    buildArgs: z.record(z.string(), z.string()).optional(),
})
export type ServiceBuildSaveInput = z.input<
    typeof serviceBuildSaveInputSchema
>

export const serviceBuildSavedSchema = z.object({
    saved: z.boolean(),
    message: z.string().nullable(),
})
export type ServiceBuildSaved = z.output<typeof serviceBuildSavedSchema>

// ─── Procedures ─────────────────────────────────────────────────────────────

const serviceBuildOverviewOps = standard.zod(
    serviceBuildOverviewSchema,
    'serviceBuildOverview'
)

export const serviceBuildOverviewContract = serviceBuildOverviewOps
    .read({
        idFieldName: 'serviceId',
        idSchema: serviceBuildIdSchema,
    })
    .summary('Build settings and deployment rules of a service')
    .input((b) =>
        b.params(
            (p) => p`/services/${p('serviceId', serviceBuildIdSchema)}/build`
        )
    )
    .output(serviceBuildOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceBuildRunsOps = standard.zod(
    serviceBuildRunsSchema,
    'serviceBuildRuns'
)

export const serviceBuildRunsContract = serviceBuildRunsOps
    .list()
    .summary('Build and release runs of a service, newest first')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceBuildIdSchema)}/build/runs`
            )
            .query(serviceBuildRunsQuerySchema)
    )
    .output(serviceBuildRunsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceBuildSaveOps = standard.zod(
    serviceBuildSavedSchema,
    'serviceBuildSave'
)

/**
 * A PATCH, like every config write in this API: a field left out keeps its stored
 * value. There is deliberately no cache-clear procedure — the runtime exposes none.
 */
export const serviceBuildSaveContract = serviceBuildSaveOps
    .patch({
        idFieldName: 'serviceId',
        idSchema: serviceBuildIdSchema,
    })
    .summary('Save the build settings of a service')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceBuildIdSchema)}/build`
            )
            .body(serviceBuildSaveInputSchema)
    )
    .output(serviceBuildSavedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceBuildContract = oc.router({
    overview: serviceBuildOverviewContract,
    runs: serviceBuildRunsContract,
    save: serviceBuildSaveContract,
})

export type ServiceBuildContract = typeof serviceBuildContract
