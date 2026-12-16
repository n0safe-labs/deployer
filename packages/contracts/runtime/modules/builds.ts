import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The runtime's build ledger: attempts, logs, artifacts and node capabilities.
 *
 * ── WHAT THIS IS, AND WHAT IT IS NOT ─────────────────────────────────────
 * This is the RUNTIME half of C05: the procedures the runtime serves over
 * `build_attempts`, `build_log_chunks` and `build_artifacts`, plus the honest
 * capability probe a client needs before it asks for a builder. The dashboard's
 * screen-shaped surface lives in `@deployer/bff-contracts/modules/builds`; the
 * BFF maps these answers explicitly, so a screen change cannot silently move a
 * service's contract.
 *
 * ── WHY EVERY FAILED BUILD CARRIES A STAGE ───────────────────────────────
 * "Build failed" is not actionable. `stage` names the step (`source`, `detect`,
 * `build`, `push`, `sbom`, `provenance`, `finalize`), `exitCode` is the child
 * process's, and `logTail` is the bounded, secret-redacted end of the output.
 * A builder whose toolchain is absent is `state: 'unavailable'` — a typed
 * refusal with an install hint, never a failed build and never a fake image.
 *
 * ── WHY `digestState` EXISTS ─────────────────────────────────────────────
 * A build can succeed and still leave no digest (a local image the daemon
 * cannot report, a registry that answered without a digest). That is a typed
 * gap (`missing` + reason), not an invitation to rebuild or to guess a tag: a
 * replay or a rollback needs the exact bytes, and a tag does not identify them.
 *
 * Every exported symbol is prefixed `build…` so the package barrel can `export *`
 * without collisions.
 */

// ─── Attempts ────────────────────────────────────────────────────────────────

export const buildAttemptStateSchema = z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'unavailable',
])
export type BuildAttemptState = z.output<typeof buildAttemptStateSchema>

export const buildStageSchema = z.enum([
    'source',
    'detect',
    'build',
    'push',
    'sbom',
    'provenance',
    'finalize',
])
export type BuildStage = z.output<typeof buildStageSchema>

export const buildFailureSchema = z.object({
    stage: buildStageSchema,
    exitCode: z.number().int().nullable(),
    reason: z.string(),
    logTail: z.string(),
})
export type BuildFailure = z.output<typeof buildFailureSchema>

export const buildExecutionModeSchema = z.enum(['local', 'remote'])
export type BuildExecutionMode = z.output<typeof buildExecutionModeSchema>

/** The build-time limits resolved when the attempt ran; null when none were recorded. */
export const buildAttemptLimitsSchema = z.object({
    timeoutMs: z.number().int().positive(),
    cpuCores: z.number().positive().nullable(),
    memoryMiB: z.number().int().positive().nullable(),
})
export type BuildAttemptLimits = z.output<typeof buildAttemptLimitsSchema>

export const buildAttemptSchema = z.object({
    id: z.uuid(),
    deploymentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    projectId: z.uuid().nullable(),
    builder: z.string(),
    builderRequested: z.string().nullable(),
    builderReason: z.string().nullable(),
    state: buildAttemptStateSchema,
    executionMode: buildExecutionModeSchema,
    runnerName: z.string().nullable(),
    sourceRef: z.string().nullable(),
    image: z.string().nullable(),
    imageDigest: z.string().nullable(),
    failure: buildFailureSchema.nullable(),
    buildLimits: buildAttemptLimitsSchema.nullable(),
    lastLogSeq: z.number().int().nonnegative().nullable(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    createdAt: z.string(),
})
export type BuildAttempt = z.output<typeof buildAttemptSchema>

export const buildAttemptListQuerySchema = z.object({
    projectId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    deploymentId: z.uuid().optional(),
    state: buildAttemptStateSchema.optional(),
    cursor: z.string().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
})
export type BuildAttemptListQuery = z.output<typeof buildAttemptListQuerySchema>

export const buildAttemptListSchema = z.object({
    attempts: z.array(buildAttemptSchema),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    generatedAt: z.string(),
})
export type BuildAttemptList = z.output<typeof buildAttemptListSchema>

// ─── Logs ────────────────────────────────────────────────────────────────────

export const buildLogLineStreamSchema = z.enum(['stdout', 'stderr', 'stage'])
export type BuildLogLineStream = z.output<typeof buildLogLineStreamSchema>

export const buildLogLineSchema = z.object({
    attemptId: z.uuid(),
    seq: z.number().int().nonnegative(),
    at: z.string(),
    stream: buildLogLineStreamSchema,
    text: z.string(),
    redactions: z.number().int().nonnegative(),
})
export type BuildLogLine = z.output<typeof buildLogLineSchema>

export const buildLogsQuerySchema = z.object({
    afterSeq: z.coerce.number().int().nonnegative().optional(),
    limit: z.coerce.number().int().min(1).max(1_000).default(500),
})
export type BuildLogsQuery = z.output<typeof buildLogsQuerySchema>

export const buildLogsSchema = z.object({
    attemptId: z.uuid(),
    lines: z.array(buildLogLineSchema.omit({ attemptId: true })),
    nextSeq: z.number().int().nonnegative(),
    hasMore: z.boolean(),
    truncated: z.boolean(),
    totalLines: z.number().int().nonnegative(),
    generatedAt: z.string(),
})
export type BuildLogs = z.output<typeof buildLogsSchema>

// ─── Artifacts ───────────────────────────────────────────────────────────────

export const buildSbomSchema = z.object({
    status: z.enum(['generated', 'unavailable', 'skipped']),
    format: z.string().nullable(),
    generator: z.string().nullable(),
    packageCount: z.number().int().nonnegative().nullable(),
    documentSha256: z.string().nullable(),
    reason: z.string().nullable(),
    manualCommand: z.string().nullable(),
})
export type BuildSbom = z.output<typeof buildSbomSchema>

export const buildProvenanceSchema = z.object({
    status: z.enum(['attested', 'missing', 'skipped']),
    predicateType: z.string().nullable(),
    documentSha256: z.string().nullable(),
    builder: z.string().nullable(),
    reason: z.string().nullable(),
    manualCommand: z.string().nullable(),
})
export type BuildProvenance = z.output<typeof buildProvenanceSchema>

export const buildArtifactSchema = z.object({
    id: z.uuid(),
    attemptId: z.uuid(),
    deploymentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    projectId: z.uuid().nullable(),
    image: z.string(),
    digest: z.string().nullable(),
    digestState: z.enum(['recorded', 'missing']),
    digestFailureReason: z.string().nullable(),
    sbom: buildSbomSchema,
    provenance: buildProvenanceSchema,
    signature: z.object({
        status: z.enum(['verified', 'failed', 'skipped', 'unavailable']),
        detail: z.string().nullable(),
    }),
    createdAt: z.string(),
})
export type BuildArtifact = z.output<typeof buildArtifactSchema>

export const buildArtifactListQuerySchema = z.object({
    projectId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    deploymentId: z.uuid().optional(),
    cursor: z.string().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
})
export type BuildArtifactListQuery = z.output<
    typeof buildArtifactListQuerySchema
>

export const buildArtifactListSchema = z.object({
    artifacts: z.array(buildArtifactSchema),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    generatedAt: z.string(),
})
export type BuildArtifactList = z.output<typeof buildArtifactListSchema>

// ─── Capabilities ────────────────────────────────────────────────────────────

export const buildCapabilitiesSchema = z.object({
    builders: z.array(
        z.object({
            kind: z.string(),
            available: z.boolean(),
            tool: z.string().nullable(),
            reason: z.string().nullable(),
        })
    ),
    sbom: z.object({
        available: z.boolean(),
        tool: z.string().nullable(),
        reason: z.string().nullable(),
        manualCommand: z.string().nullable(),
    }),
    provenance: z.object({
        mode: z.enum(['buildx', 'statement', 'unavailable']),
        reason: z.string().nullable(),
    }),
    registry: z.object({
        configured: z.boolean(),
        host: z.string().nullable(),
        credentialSource: z.enum(['platform', 'project', 'none']),
    }),
    buildServer: z.object({
        enabled: z.boolean(),
        name: z.string().nullable(),
        label: z.string().nullable(),
        concurrency: z.number().int().nullable(),
        fallbackPolicy: z.enum(['fail', 'local']).nullable(),
    }),
    generatedAt: z.string(),
})
export type BuildCapabilities = z.output<typeof buildCapabilitiesSchema>

// ─── Operations ──────────────────────────────────────────────────────────────

const attemptOps = standard.zod(buildAttemptSchema, 'buildAttempt')
const attemptListOps = standard.zod(buildAttemptListSchema, 'buildAttemptList')
const buildLogsOps = standard.zod(buildLogsSchema, 'buildLogs')
const artifactOps = standard.zod(buildArtifactSchema, 'buildArtifact')
const artifactListOps = standard.zod(
    buildArtifactListSchema,
    'buildArtifactList'
)
const capabilitiesOps = standard.zod(
    buildCapabilitiesSchema,
    'buildCapabilities'
)

export const buildAttemptsContract = attemptListOps
    .list()
    .path('/builds/attempts')
    .input((b) => b.query(buildAttemptListQuerySchema))
    .output(buildAttemptListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildAttemptContract = attemptOps
    .read()
    .path('/builds/attempts/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(buildAttemptSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildLogsContract = buildLogsOps
    .read()
    .path('/builds/attempts/{id}/logs')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(buildLogsQuerySchema)
    )
    .output(buildLogsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One SSE event per log line; `seq` is the resume cursor. */
export const buildLogStreamContract = standard
    .zod(buildLogLineSchema, 'buildLogStream')
    .list()
    .path('/builds/attempts/{id}/logs/stream')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .query(buildLogsQuerySchema.omit({ limit: true }))
    )
    .output((b) => b.observable(buildLogLineSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildArtifactListContract = artifactListOps
    .list()
    .path('/builds/artifacts')
    .input((b) => b.query(buildArtifactListQuerySchema))
    .output(buildArtifactListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildArtifactContract = artifactOps
    .read()
    .path('/builds/artifacts/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(buildArtifactSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildCapabilitiesContract = capabilitiesOps
    .list()
    .path('/builds/capabilities')
    .input(z.object({}).optional())
    .output(buildCapabilitiesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The runtime's `builds` group.
 *
 * `registryCredentials`, `registryImages`, `deleteRegistryTag`, `registryGc` and
 * `vulnerabilities` are NOT here: they belong to the `registry` group, which owns
 * every registry credential and its policy.
 */
export const buildsContract = oc.router({
    attempts: buildAttemptsContract,
    attempt: buildAttemptContract,
    logs: buildLogsContract,
    logStream: buildLogStreamContract,
    artifacts: buildArtifactListContract,
    artifact: buildArtifactContract,
    capabilities: buildCapabilitiesContract,
})
