import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Builds — the dashboard's `/builds` screen and the registry panel beside it.
 *
 * ── WHAT THIS CONTRACT IS ─────────────────────────────────────────────────
 * C05's dashboard-facing surface over three real things the runtime owns:
 *
 *   • the build ATTEMPT ledger (`build_attempts`): one row per builder run, with
 *     the builder that ran, the source ref, the produced image digest, the
 *     terminal state, and — when it failed — the stage, the exit code and a
 *     bounded, secret-redacted log tail;
 *   • the build LOG stream (`build_log_chunks`): bounded persisted chunks plus a
 *     live SSE tail from the real child process, resumable by sequence number;
 *   • the ARTIFACT record (`build_artifacts`): image + digest + SBOM + provenance,
 *     where a missing digest is a typed failure and never a rebuild guess.
 *
 * The registry half reads the same runtime: per-project push/pull credentials,
 * the image/tag/digest listing resolved from the registry itself (with the
 * honest `registryError` when the registry cannot be listed) and the stored scan
 * verdict for a digest. None of it invents a verdict: an unscanned image says
 * `status: 'unavailable'` with the manual command.
 *
 * ── WHY `unavailable` IS A STATE ──────────────────────────────────────────
 * A builder whose toolchain is absent (no `nixpacks` binary, no `pack` CLI, no
 * remote build server) produces a typed refusal, not a failed build and never a
 * fake success. The screen renders that state distinctly so an operator reads
 * "install the tool" instead of "your Dockerfile is broken".
 *
 * Every exported symbol is prefixed `build…` so the BFF barrel can `export *`
 * without collisions.
 */

// ─── Attempts ────────────────────────────────────────────────────────────────

/** A terminal `unavailable` attempt is a refusal: the builder could not run here. */
export const buildAttemptStateSchema = z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'unavailable',
])
export type BuildAttemptState = z.output<typeof buildAttemptStateSchema>

/**
 * The pipeline stage a failure is attributed to.
 *
 * `source` is the checkout/extract, `detect` the builder selection, `build` the
 * builder itself, `push` the registry upload, `sbom`/`provenance` the evidence
 * steps, `finalize` the digest/persist write. The stage is what makes a failure
 * actionable: "push refused by registry" and "docker build exited 1" are both
 * `failed` attempts and must not read the same.
 */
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

/** Bounded and already redacted by the runtime; never the whole build log. */
export const buildFailureSchema = z.object({
    stage: buildStageSchema,
    /** The child process exit code when a process ran; null for a refusal. */
    exitCode: z.number().int().nullable(),
    /** One sentence the operator can act on. */
    reason: z.string(),
    /** At most the configured tail (default 40 lines), secret-redacted. */
    logTail: z.string(),
})
export type BuildFailure = z.output<typeof buildFailureSchema>

/**
 * How the builder's toolchain is reached. `local` runs on the deploy node's
 * Docker daemon; `remote` is the registered build server. `unavailable` is the
 * typed refusal when neither can run the requested builder.
 */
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
    /** The deployment this build served; null for an ad-hoc/standalone build. */
    deploymentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    projectId: z.uuid().nullable(),
    /** The strategy key that ran (`dockerfile`, `nixpacks`, `railpack`, `buildpack`, `docker_compose`, `static`). */
    builder: z.string(),
    /** What the service or the caller asked for; differs from `builder` when detection chose. */
    builderRequested: z.string().nullable(),
    /** Why detection picked `builder` (DEPLOY-010); null when the caller named it. */
    builderReason: z.string().nullable(),
    state: buildAttemptStateSchema,
    executionMode: buildExecutionModeSchema,
    /** The build server's label when `executionMode` is `remote`. */
    runnerName: z.string().nullable(),
    /** Commit sha / branch / tag the checkout resolved, when the source has one. */
    sourceRef: z.string().nullable(),
    image: z.string().nullable(),
    /** The produced digest (`sha256:…`). A `succeeded` attempt always has one; see `artifact`. */
    imageDigest: z.string().nullable(),
    failure: buildFailureSchema.nullable(),
    buildLimits: buildAttemptLimitsSchema.nullable(),
    /** The highest persisted log chunk sequence, for resuming the stream. */
    lastLogSeq: z.number().int().nonnegative().nullable(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    /** Wall-clock duration; null while running. */
    durationMs: z.number().int().nonnegative().nullable(),
    createdAt: z.string(),
})
export type BuildAttempt = z.output<typeof buildAttemptSchema>

export const buildAttemptListQuerySchema = z.object({
    projectId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    deploymentId: z.uuid().optional(),
    state: buildAttemptStateSchema.optional(),
    /** Opaque cursor: the `createdAt|id` pair of the last row returned. */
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

/** `stage` lines are the platform's own progress markers, not the tool's output. */
export const buildLogStreamSchema = z.enum(['stdout', 'stderr', 'stage'])
export type BuildLogStream = z.output<typeof buildLogStreamSchema>

/**
 * One persisted log line.
 *
 * `seq` is monotonic per attempt and is the resume cursor for both the history
 * read and the SSE feed (`Last-Event-ID` carries the same value). Lines are
 * already redacted; `redactions` counts how many replacements this line had (the
 * values never travel).
 */
export const buildLogLineSchema = z.object({
    attemptId: z.uuid(),
    seq: z.number().int().nonnegative(),
    at: z.string(),
    stream: buildLogStreamSchema,
    text: z.string(),
    redactions: z.number().int().nonnegative(),
})
export type BuildLogLine = z.output<typeof buildLogLineSchema>

export const buildLogsQuerySchema = z.object({
    /** Resume after this line; omit for the beginning. */
    afterSeq: z.coerce.number().int().nonnegative().optional(),
    limit: z.coerce.number().int().min(1).max(1_000).default(500),
})
export type BuildLogsQuery = z.output<typeof buildLogsQuerySchema>

export const buildLogsSchema = z.object({
    attemptId: z.uuid(),
    lines: z.array(buildLogLineSchema.omit({ attemptId: true })),
    /** The highest returned/seen sequence; the next `afterSeq`. */
    nextSeq: z.number().int().nonnegative(),
    hasMore: z.boolean(),
    /** True when the attempt's capture limit was reached and lines were dropped. */
    truncated: z.boolean(),
    /** Lines the attempt recorded in all, so a bounded read is not mistaken for the whole log. */
    totalLines: z.number().int().nonnegative(),
    generatedAt: z.string(),
})
export type BuildLogs = z.output<typeof buildLogsSchema>

// ─── Artifacts ───────────────────────────────────────────────────────────────

/**
 * SBOM state for an image. `unavailable` is honest: the manifest does not exist,
 * `manualCommand` is what the operator runs to produce it, and the artifact is
 * refused as `digest`-incomplete only when policy says the SBOM is required.
 */
export const buildSbomSchema = z.object({
    status: z.enum(['generated', 'unavailable', 'skipped']),
    format: z.string().nullable(),
    generator: z.string().nullable(),
    packageCount: z.number().int().nonnegative().nullable(),
    /** SHA-256 of the stored document; null when nothing was stored. */
    documentSha256: z.string().nullable(),
    /** Why it is unavailable/skipped; null when generated. */
    reason: z.string().nullable(),
    /** The exact command an operator can run (`syft …`); null when not applicable. */
    manualCommand: z.string().nullable(),
})
export type BuildSbom = z.output<typeof buildSbomSchema>

/**
 * Provenance of the image, as buildx attestation or an in-toto statement.
 * `attested` carries the predicate type and the statement digest; a `missing`
 * state is a typed gap, never an invented statement.
 */
export const buildProvenanceSchema = z.object({
    status: z.enum(['attested', 'missing', 'skipped']),
    /** `slsaprovenance` / `https://slsa.dev/provenance/v1` / `in-toto`. */
    predicateType: z.string().nullable(),
    /** SHA-256 of the stored statement. */
    documentSha256: z.string().nullable(),
    /** The builder identity recorded in the statement (`nixpacks`, `dockerfile`, `pack`). */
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
    /**
     * A succeeded attempt whose digest could not be read back is a typed failure
     * (`digestState: 'missing'`) — never a rebuild, never a guessed tag.
     */
    digest: z.string().nullable(),
    digestState: z.enum(['recorded', 'missing']),
    digestFailureReason: z.string().nullable(),
    sbom: buildSbomSchema,
    provenance: buildProvenanceSchema,
    /** Signature/attestation verification (cosign), when the policy asked for it. */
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

/**
 * What this node can actually build and attest right now.
 *
 * This is the honest catalog: a builder listed with `available: false` carries
 * the reason and the install hint, and the deploy path refuses it with the same
 * sentence. `sbom.tool`/`provenance.mode` say which evidence path is real here.
 */
export const buildCapabilitiesSchema = z.object({
    builders: z.array(
        z.object({
            kind: z.string(),
            available: z.boolean(),
            /** The toolchain binary or mechanism (`docker`, `nixpacks`, `pack`, `buildx`). */
            tool: z.string().nullable(),
            reason: z.string().nullable(),
        })
    ),
    sbom: z.object({
        available: z.boolean(),
        tool: z.string().nullable(),
        reason: z.string().nullable(),
        /** What an operator runs to produce the SBOM for an image. */
        manualCommand: z.string().nullable(),
    }),
    provenance: z.object({
        /** `buildx` when the local builder attaches attestations, `statement` for in-toto. */
        mode: z.enum(['buildx', 'statement', 'unavailable']),
        reason: z.string().nullable(),
    }),
    registry: z.object({
        configured: z.boolean(),
        host: z.string().nullable(),
        /** `platform` for `DEPLOYER_REGISTRY`, `project` for a saved project credential. */
        credentialSource: z.enum(['platform', 'project', 'none']),
    }),
    /** The remote build server this node may use, when one is enabled. */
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

// ─── Project registry credentials ────────────────────────────────────────────

export const buildRegistryCredentialSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    /** The registry host the credential serves (`ghcr.io`, `registry.example:5000`). */
    host: z.string(),
    username: z.string(),
    /** The password/token is sealed and write-only. */
    hasPassword: z.boolean(),
    isActive: z.boolean(),
    /** Whether a build/pull used it; null when nothing recorded a use. */
    lastUsedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type BuildRegistryCredential = z.output<
    typeof buildRegistryCredentialSchema
>

export const buildRegistryCredentialListSchema = z.object({
    credentials: z.array(buildRegistryCredentialSchema),
})
export type BuildRegistryCredentialList = z.output<
    typeof buildRegistryCredentialListSchema
>

/** A host is unique per project; the host is normalized before storage. */
export const buildRegistryCredentialSaveSchema = z.object({
    projectId: z.uuid(),
    name: z.string().trim().min(1).max(120),
    host: z.string().trim().min(1).max(255),
    username: z.string().trim().min(1).max(255),
    /** Omit to keep the stored secret on update; required on create. */
    password: z.string().min(1).max(4_096).optional(),
    isActive: z.boolean().optional(),
})
export type BuildRegistryCredentialSave = z.input<
    typeof buildRegistryCredentialSaveSchema
>

export const buildRegistryCredentialRemoveSchema = z.object({
    removed: z.literal(true),
})
export type BuildRegistryCredentialRemove = z.output<
    typeof buildRegistryCredentialRemoveSchema
>

// ─── Registry images, tags, digests, scans ───────────────────────────────────

/**
 * The stored scan verdict for one digest.
 *
 * `unavailable` means no scan row exists — the screen then shows the manual
 * scan command from `buildCapabilities`. Counts are the scanner's own; a
 * severity the scanner did not report stays `0`, never "unknown ⇒ critical".
 */
export const buildVulnerabilitySummarySchema = z.object({
    status: z.enum(['scanned', 'unavailable']),
    scanner: z.string().nullable(),
    scannedAt: z.string().nullable(),
    counts: z.object({
        critical: z.number().int().nonnegative(),
        high: z.number().int().nonnegative(),
        medium: z.number().int().nonnegative(),
        low: z.number().int().nonnegative(),
        unknown: z.number().int().nonnegative(),
    }),
    /** The scanner's findings, bounded by the runtime read. */
    findings: z.array(
        z.object({
            id: z.string().nullable(),
            package: z.string().nullable(),
            version: z.string().nullable(),
            severity: z.string().nullable(),
            title: z.string().nullable(),
            fixedIn: z.string().nullable(),
        })
    ),
    reason: z.string().nullable(),
    manualCommand: z.string().nullable(),
})
export type BuildVulnerabilitySummary = z.output<
    typeof buildVulnerabilitySummarySchema
>

export const buildRegistryImageSchema = z.object({
    /** The runnable reference (`registry.example/app:tag` or `@sha256:…`). */
    reference: z.string(),
    repository: z.string(),
    tag: z.string().nullable(),
    digest: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    updatedAt: z.string().nullable(),
    /** The deployment that produced this digest, when the ledger knows it. */
    deploymentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    /** False when the registry held the tag but its manifest could not be read. */
    resolved: z.boolean(),
})
export type BuildRegistryImage = z.output<typeof buildRegistryImageSchema>

export const buildRegistryImageListQuerySchema = z.object({
    projectId: z.uuid(),
    /** Restrict to one repository; omit to list the project's repositories. */
    repository: z.string().min(1).max(500).optional(),
    cursor: z.string().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type BuildRegistryImageListQuery = z.output<
    typeof buildRegistryImageListQuerySchema
>

export const buildRegistryImageListSchema = z.object({
    images: z.array(buildRegistryImageSchema),
    repositories: z.array(z.string()),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    /**
     * The registry could not be listed (no credential, unsupported `_catalog`,
     * unreachable). `images` then carries what the build ledger knows, and this
     * sentence says the list is not the registry's.
     */
    registryError: z.string().nullable(),
    generatedAt: z.string(),
})
export type BuildRegistryImageList = z.output<
    typeof buildRegistryImageListSchema
>

export const buildRegistryImageInspectQuerySchema = z.object({
    projectId: z.uuid(),
    repository: z.string().min(1).max(500),
    /** A tag or a digest; exactly one is required by the runtime. */
    reference: z.string().min(1).max(500),
})
export type BuildRegistryImageInspectQuery = z.output<
    typeof buildRegistryImageInspectQuerySchema
>

export const buildRegistryImageInspectSchema = z.object({
    image: buildRegistryImageSchema,
    /** Every tag of the repository, so the screen can switch without a new call. */
    tags: z.array(
        z.object({
            name: z.string(),
            digest: z.string().nullable(),
            sizeBytes: z.number().int().nonnegative().nullable(),
            updatedAt: z.string().nullable(),
        })
    ),
    /** The manifest digest for the requested reference; null when unreadable. */
    manifestDigest: z.string().nullable(),
    mediaType: z.string().nullable(),
    vulnerabilities: buildVulnerabilitySummarySchema,
    /** The artifact row for this digest, when this platform built it. */
    artifact: buildArtifactSchema.nullable(),
    registryError: z.string().nullable(),
    generatedAt: z.string(),
})
export type BuildRegistryImageInspect = z.output<
    typeof buildRegistryImageInspectSchema
>

export const buildRegistryDeleteTagQuerySchema = z.object({
    projectId: z.uuid(),
    repository: z.string().min(1).max(500),
    tag: z.string().min(1).max(255),
})
export type BuildRegistryDeleteTagQuery = z.input<
    typeof buildRegistryDeleteTagQuerySchema
>

export const buildRegistryDeleteTagResultSchema = z.object({
    repository: z.string(),
    tag: z.string(),
    /** True only when the registry answered the tag delete with success. */
    deleted: z.boolean(),
    reason: z.string().nullable(),
})
export type BuildRegistryDeleteTagResult = z.output<
    typeof buildRegistryDeleteTagResultSchema
>

export const buildRegistryGcBodySchema = z.object({
    projectId: z.uuid(),
    /** Plan only; the default so a mistaken click cannot delete a tag. */
    dryRun: z.boolean().default(true),
    /** Keep at least this many newest tags per repository. */
    keepLast: z.number().int().min(1).max(50).default(5),
    /** Also drop tags older than this; null keeps the age rule off. */
    olderThanDays: z.number().int().min(1).max(3650).nullable().default(null),
})
export type BuildRegistryGcBody = z.input<typeof buildRegistryGcBodySchema>

export const buildRegistryGcResultSchema = z.object({
    dryRun: z.boolean(),
    /** Tags the policy selected, with the reason it selected them. */
    candidates: z.array(
        z.object({
            repository: z.string(),
            tag: z.string(),
            digest: z.string().nullable(),
            reason: z.string(),
        })
    ),
    deleted: z.array(z.object({ repository: z.string(), tag: z.string() })),
    refused: z.array(
        z.object({
            repository: z.string(),
            tag: z.string(),
            reason: z.string(),
        })
    ),
    /** Bytes reclaimed; null when the registry cannot report it. */
    reclaimedBytes: z.number().int().nonnegative().nullable(),
    registryError: z.string().nullable(),
    completedAt: z.string(),
})
export type BuildRegistryGcResult = z.output<typeof buildRegistryGcResultSchema>

export const buildVulnerabilitiesQuerySchema = z.object({
    projectId: z.uuid(),
    repository: z.string().min(1).max(500),
    digest: z.string().min(1).max(500),
    limit: z.coerce.number().int().min(1).max(500).default(100),
})
export type BuildVulnerabilitiesQuery = z.output<
    typeof buildVulnerabilitiesQuerySchema
>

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
const registryCredentialOps = standard.zod(
    buildRegistryCredentialSchema,
    'buildRegistryCredential'
)
const registryCredentialListOps = standard.zod(
    buildRegistryCredentialListSchema,
    'buildRegistryCredentialList'
)
const registryCredentialRemoveOps = standard.zod(
    buildRegistryCredentialRemoveSchema,
    'buildRegistryCredentialRemove'
)
const registryImageListOps = standard.zod(
    buildRegistryImageListSchema,
    'buildRegistryImageList'
)
const registryImageInspectOps = standard.zod(
    buildRegistryImageInspectSchema,
    'buildRegistryImageInspect'
)
const registryDeleteTagOps = standard.zod(
    buildRegistryDeleteTagResultSchema,
    'buildRegistryDeleteTag'
)
const registryGcOps = standard.zod(
    buildRegistryGcResultSchema,
    'buildRegistryGc'
)
const vulnerabilitiesOps = standard.zod(
    buildVulnerabilitySummarySchema,
    'buildVulnerabilities'
)

/** Attempt history, newest first. Every filter is optional; the scope is the caller's. */
export const buildAttemptListContract = attemptListOps
    .list()
    .path('/builds/attempts')
    .input((b) => b.query(buildAttemptListQuerySchema))
    .output(buildAttemptListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One attempt, including its failure stage/exit code/log tail. */
export const bffBuildAttemptContract = attemptOps
    .read()
    .path('/builds/attempts/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(buildAttemptSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The persisted log history of one attempt, paged by sequence. */
export const bffBuildLogsContract = buildLogsOps
    .read()
    .path('/builds/attempts/{id}/logs')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(buildLogsQuerySchema)
    )
    .output(buildLogsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The live log tail over SSE.
 *
 * Each event is one line carrying its `seq`; the client resumes with the same
 * value (`afterSeq` or `Last-Event-ID`). One connection per open viewer, no poll.
 */
export const bffBuildLogStreamContract = standard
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

/** Artifacts (image + digest + SBOM + provenance) for a project, service or deployment. */
export const bffBuildArtifactListContract = artifactListOps
    .list()
    .path('/builds/artifacts')
    .input((b) => b.query(buildArtifactListQuerySchema))
    .output(buildArtifactListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffBuildArtifactContract = artifactOps
    .read()
    .path('/builds/artifacts/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(buildArtifactSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Builder/SBOM/provenance/registry availability on this node. */
export const bffBuildCapabilitiesContract = capabilitiesOps
    .list()
    .path('/builds/capabilities')
    .input(z.object({}).optional())
    .output(buildCapabilitiesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Per-project push/pull credentials. The secret is write-only. */
export const buildRegistryCredentialListContract = registryCredentialListOps
    .list()
    .path('/builds/registry/credentials')
    .input((b) => b.query(z.object({ projectId: z.uuid() })))
    .output(buildRegistryCredentialListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Create (no `id`) or update (with `id`) one credential; the host is unique per project. */
export const buildRegistryCredentialSaveContract = registryCredentialOps
    .create()
    .path('/builds/registry/credentials')
    .input((b) =>
        b.body(
            buildRegistryCredentialSaveSchema.extend({
                id: z.uuid().optional(),
            })
        )
    )
    .output(buildRegistryCredentialSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildRegistryCredentialRemoveContract = registryCredentialRemoveOps
    .delete()
    .path('/builds/registry/credentials/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .query(z.object({ projectId: z.uuid() }))
    )
    .output(buildRegistryCredentialRemoveSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildRegistryImageListContract = registryImageListOps
    .list()
    .path('/builds/registry/images')
    .input((b) => b.query(buildRegistryImageListQuerySchema))
    .output(buildRegistryImageListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildRegistryImageInspectContract = registryImageInspectOps
    .list()
    .path('/builds/registry/image')
    .input((b) => b.query(buildRegistryImageInspectQuerySchema))
    .output(buildRegistryImageInspectSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildRegistryDeleteTagContract = registryDeleteTagOps
    .delete()
    .path('/builds/registry/tags')
    .input((b) => b.query(buildRegistryDeleteTagQuerySchema))
    .output(buildRegistryDeleteTagResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Retention/GC; `dryRun` defaults to true and is the only safe default. */
export const buildRegistryGcContract = registryGcOps
    .create()
    .path('/builds/registry/gc')
    .input((b) => b.body(buildRegistryGcBodySchema))
    .output(buildRegistryGcResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The stored scan verdict for one digest; `unavailable` carries the manual command. */
export const buildVulnerabilitiesContract = vulnerabilitiesOps
    .list()
    .path('/builds/registry/vulnerabilities')
    .input((b) => b.query(buildVulnerabilitiesQuerySchema))
    .output(buildVulnerabilitySummarySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffBuildsContract = oc.router({
    attempts: buildAttemptListContract,
    attempt: bffBuildAttemptContract,
    logs: bffBuildLogsContract,
    logStream: bffBuildLogStreamContract,
    artifacts: bffBuildArtifactListContract,
    artifact: bffBuildArtifactContract,
    capabilities: bffBuildCapabilitiesContract,
    registryCredentials: buildRegistryCredentialListContract,
    saveRegistryCredential: buildRegistryCredentialSaveContract,
    removeRegistryCredential: buildRegistryCredentialRemoveContract,
    registryImages: buildRegistryImageListContract,
    registryImage: buildRegistryImageInspectContract,
    deleteRegistryTag: buildRegistryDeleteTagContract,
    registryGc: buildRegistryGcContract,
    vulnerabilities: buildVulnerabilitiesContract,
})
