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
 * ── WHY THE RULES ARE MUTABLE HERE ─────────────────────────────────────────
 * Deployment rules belong to the PROJECT, not the service: the project service owns
 * the table and validates every write. This screen reads them through `triggers` and
 * edits them through `createTrigger`/`updateTrigger`/`deleteTrigger`, which resolve the
 * project from the service row. The panel warns that a change is project-wide; the BFF
 * never trusts a project id from the client.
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
    /** Read from `builderConfig.buildResources`; null when the service never saved one. */
    timeoutMinutes: z.number().nullable(),
    buildCpu: z.number().nullable(),
    buildMemoryMiB: z.number().nullable(),
})
export type ServiceBuildSettings = z.output<typeof serviceBuildSettingsSchema>

// ─── Deployment rules ───────────────────────────────────────────────────────

export const serviceBuildTriggerSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    event: z.enum([
        'push',
        'pull_request',
        'tag',
        'release',
        'schedule',
        'manual',
    ]),
    action: z.enum(['deploy', 'preview', 'skip']),
    enabled: z.boolean(),
    priority: z.number().int(),
    branchPattern: z.string().nullable(),
    tagPattern: z.string().nullable(),
    /** The rule's include globs, kept separate from the service's own watch list. */
    watchPaths: z.array(z.string()),
    excludePaths: z.array(z.string()),
    /** When true every include glob must match, not just one. */
    requireAllPaths: z.boolean(),
    /** The provider-neutral custom condition, when the rule has one. */
    customCondition: z.string().nullable(),
    bypassCache: z.boolean(),
})
export type ServiceBuildTrigger = z.output<typeof serviceBuildTriggerSchema>

/**
 * The editable deployment rule. `event` and `action` are the PR/branch/skip
 * policy: `pull_request` + `deploy|preview|skip` decides what a PR does, a
 * `push` rule with `skip` is the explicit skip rule, and a `tag` rule gates
 * releases cut from a tag.
 */
export const serviceBuildTriggerWriteSchema = z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(500).nullable().optional(),
    event: z.enum([
        'push',
        'pull_request',
        'tag',
        'release',
        'schedule',
        'manual',
    ]),
    action: z.enum(['deploy', 'preview', 'skip']),
    enabled: z.boolean().optional(),
    priority: z.number().int().min(0).optional(),
    branchPattern: z.string().min(1).max(300).nullable().optional(),
    tagPattern: z.string().min(1).max(300).nullable().optional(),
    watchPaths: z.array(z.string().min(1).max(300)).max(50).optional(),
    excludePaths: z.array(z.string().min(1).max(300)).max(50).optional(),
    requireAllPaths: z.boolean().optional(),
    customCondition: z.string().max(2_000).nullable().optional(),
    bypassCache: z.boolean().optional(),
})
export type ServiceBuildTriggerWriteInput = z.input<
    typeof serviceBuildTriggerWriteSchema
>

export const serviceBuildTriggerPatchSchema =
    serviceBuildTriggerWriteSchema.partial()
export type ServiceBuildTriggerPatchInput = z.input<
    typeof serviceBuildTriggerPatchSchema
>

export const serviceBuildTriggerDeletedSchema = z.object({
    deleted: z.boolean(),
})
export type ServiceBuildTriggerDeleted = z.output<
    typeof serviceBuildTriggerDeletedSchema
>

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
export type ServiceBuildRunStatus = z.output<typeof serviceBuildRunStatusSchema>

export const serviceBuildRunSourceSchema = z.enum([
    'github',
    'gitlab',
    'gitea',
    'bitbucket',
    'git',
    'upload',
    'custom',
])
export type ServiceBuildRunSource = z.output<typeof serviceBuildRunSourceSchema>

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
    /** Build timeout in minutes (1..120), stored as builderConfig.buildResources.timeoutSeconds. */
    timeoutMinutes: z.number().min(1).max(120).optional(),
    /** Build CPU cores (> 0), stored as builderConfig.buildResources.cpuCores. */
    buildCpu: z.number().positive().max(16).optional(),
    /** Build memory in MiB (>= 256), stored as builderConfig.buildResources.memoryMiB. */
    buildMemoryMiB: z.int().min(256).optional(),
})
export type ServiceBuildSaveInput = z.input<typeof serviceBuildSaveInputSchema>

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

// ─── Deployment rules: read + CRUD ──────────────────────────────────────────

const serviceBuildTriggerOps = standard.zod(
    serviceBuildTriggerSchema,
    'serviceBuildTrigger'
)

export const serviceBuildTriggersContract = serviceBuildTriggerOps
    .list()
    .summary('Deployment rules the project applies to this service')
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceBuildIdSchema)}/build/triggers`
        )
    )
    .output(z.object({ triggers: z.array(serviceBuildTriggerSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceBuildCreateTriggerContract = serviceBuildTriggerOps
    .create()
    .summary('Create a deployment rule')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceBuildIdSchema)}/build/triggers`
            )
            .body(serviceBuildTriggerWriteSchema)
    )
    .output(serviceBuildTriggerSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceBuildUpdateTriggerContract = serviceBuildTriggerOps
    .update({ idFieldName: 'triggerId', idSchema: z.uuid() })
    .summary('Update a deployment rule')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceBuildIdSchema)}/build/triggers/${p('triggerId', z.uuid())}`
            )
            .body(serviceBuildTriggerPatchSchema)
    )
    .output(serviceBuildTriggerSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceBuildDeleteTriggerContract = serviceBuildTriggerOps
    .delete({ idFieldName: 'triggerId', idSchema: z.uuid() })
    .summary('Delete a deployment rule')
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceBuildIdSchema)}/build/triggers/${p('triggerId', z.uuid())}`
        )
    )
    .output(serviceBuildTriggerDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceBuildContract = oc.router({
    overview: serviceBuildOverviewContract,
    runs: serviceBuildRunsContract,
    save: serviceBuildSaveContract,
    triggers: serviceBuildTriggersContract,
    createTrigger: serviceBuildCreateTriggerContract,
    updateTrigger: serviceBuildUpdateTriggerContract,
    deleteTrigger: serviceBuildDeleteTriggerContract,
})

export type ServiceBuildContract = typeof serviceBuildContract
