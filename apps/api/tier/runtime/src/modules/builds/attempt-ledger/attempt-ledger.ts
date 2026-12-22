import { and, desc, eq, notInArray, sql } from 'drizzle-orm'

import { services } from '@deployer/schema/global/project/deployment'
import { buildArtifacts } from '@deployer/schema/global/runtime/build-artifact'
import {
    buildAttempts,
    type BuildAttemptRow,
} from '@deployer/schema/global/runtime/build-attempt'
import { buildLogChunks } from '@deployer/schema/global/runtime/build-log-chunk'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

/**
 * C05 — the build attempt ledger, as plain functions over a Drizzle handle.
 *
 * ── WHY NO NEST/EFFECT SERVICE ────────────────────────────────────────────
 * Two very different callers write here: the artifact builder (an Effect
 * program already holding `RuntimeDb`) and the read API (a Nest controller).
 * A plain function taking the Drizzle client works inside `RuntimeDb.use(...)`
 * in both, with no second DI wiring and no hidden state; the only thing that
 * is shared is the SQL rule.
 *
 * ── ONE-SHOT TERMINAL WRITES ──────────────────────────────────────────────
 * Every non-terminal write is guarded by `state NOT IN (terminal)` and every
 * terminal write is too. A late retry, a cancel race, or a duplicate delivery
 * therefore cannot resurrect or overwrite a finished attempt: the guarded
 * UPDATE returns 0 rows and the caller sees `null`.
 */

export const BUILD_ATTEMPT_STATES = [
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'unavailable',
] as const
export type BuildAttemptState = (typeof BUILD_ATTEMPT_STATES)[number]

export const BUILD_ATTEMPT_TERMINAL_STATES = [
    'succeeded',
    'failed',
    'cancelled',
    'unavailable',
] as const
export type BuildAttemptTerminalState =
    (typeof BUILD_ATTEMPT_TERMINAL_STATES)[number]

export const BUILD_FAILURE_STAGES = [
    'source',
    'detect',
    'build',
    'push',
    'sbom',
    'provenance',
    'finalize',
] as const
export type BuildFailureStage = (typeof BUILD_FAILURE_STAGES)[number]

export type OpenBuildAttemptInput = {
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly builderRequested: string | null
    readonly sourceRef: string | null
    readonly metadata?: Record<string, unknown> | null
}

export type OpenedBuildAttempt = {
    readonly attempt: BuildAttemptRow
    readonly projectId: string | null
    /** The build-server label saved on the service, when it names one. */
    readonly buildServerLabel: string | null
}

/**
 * The service's `builderConfig` names a build-server label under one of a few
 * spellings (old plans used `buildServer`, the console writes
 * `buildServerLabel`). A value may be the label or `{ label, name }`.
 */
export function buildServerLabelOf(
    builderConfig: Record<string, unknown> | null | undefined
): string | null {
    if (!builderConfig) return null
    for (const key of ['buildServerLabel', 'buildServer', 'buildServerName']) {
        const value = builderConfig[key]
        if (typeof value === 'string' && value.trim() !== '') {
            return value.trim()
        }
        if (typeof value === 'object' && value !== null) {
            const record = value as Record<string, unknown>
            for (const nested of ['label', 'name']) {
                const candidate = record[nested]
                if (typeof candidate === 'string' && candidate.trim() !== '') {
                    return candidate.trim()
                }
            }
        }
    }
    return null
}

export function openBuildAttempt(
    db: GlobalDatabase,
    input: OpenBuildAttemptInput
): Promise<OpenedBuildAttempt> {
    return (async () => {
        let projectId: string | null = null
        let buildServerLabel: string | null = null
        if (input.serviceId !== null) {
            const [service] = await db
                .select({
                    projectId: services.projectId,
                    builderConfig: services.builderConfig,
                })
                .from(services)
                .where(eq(services.id, input.serviceId))
                .limit(1)
            if (service !== undefined) {
                projectId = service.projectId
                buildServerLabel = buildServerLabelOf(service.builderConfig)
            }
        }

        // The queue job was already claimed when this runs, so the row is
        // opened as `queued` and immediately moved to `running` in the same call:
        // the enum keeps `queued` for a future ad-hoc/standalone build, while the
        // executor's own row never lingers without a start time.
        const now = new Date()
        const [inserted] = await db
            .insert(buildAttempts)
            .values({
                deploymentId: input.deploymentId,
                serviceId: input.serviceId,
                projectId,
                builder: input.builderRequested ?? 'pending',
                builderRequested: input.builderRequested,
                state: 'queued',
                sourceRef: input.sourceRef,
                metadata: input.metadata ?? null,
                createdAt: now,
                updatedAt: now,
            })
            .returning()
        if (inserted === undefined) {
            throw new Error('The build attempt could not be opened')
        }
        const [running] = await db
            .update(buildAttempts)
            .set({ state: 'running', startedAt: now, updatedAt: now })
            .where(
                and(
                    eq(buildAttempts.id, inserted.id),
                    eq(buildAttempts.state, 'queued')
                )
            )
            .returning()
        return {
            attempt: running ?? inserted,
            projectId,
            buildServerLabel,
        }
    })()
}

/** The "not finished yet" predicate every non-terminal write carries. */
export function buildAttemptNotTerminal() {
    return notInArray(buildAttempts.state, [...BUILD_ATTEMPT_TERMINAL_STATES])
}

export async function recordBuildDetection(
    db: GlobalDatabase,
    attemptId: string,
    input: {
        readonly builder: string
        readonly builderRequested: string | null
        readonly builderReason: string | null
    }
): Promise<BuildAttemptRow | null> {
    const [row] = await db
        .update(buildAttempts)
        .set({
            builder: input.builder,
            builderRequested: input.builderRequested,
            builderReason: input.builderReason,
            updatedAt: new Date(),
        })
        .where(and(eq(buildAttempts.id, attemptId), buildAttemptNotTerminal()))
        .returning()
    return row ?? null
}

export async function recordBuildRunner(
    db: GlobalDatabase,
    attemptId: string,
    input: {
        readonly executionMode: 'local' | 'remote'
        readonly runnerName: string | null
    }
): Promise<BuildAttemptRow | null> {
    const [row] = await db
        .update(buildAttempts)
        .set({
            executionMode: input.executionMode,
            runnerName: input.runnerName,
            updatedAt: new Date(),
        })
        .where(and(eq(buildAttempts.id, attemptId), buildAttemptNotTerminal()))
        .returning()
    return row ?? null
}

/**
 * Records the image and digest the push produced, BEFORE the evidence steps,
 * so an SBOM/provenance failure still leaves the attempt naming its artifact.
 */
export async function recordBuildImage(
    db: GlobalDatabase,
    attemptId: string,
    input: { readonly image: string; readonly digest: string | null }
): Promise<BuildAttemptRow | null> {
    const [row] = await db
        .update(buildAttempts)
        .set({
            image: input.image,
            imageDigest: input.digest,
            updatedAt: new Date(),
        })
        .where(and(eq(buildAttempts.id, attemptId), buildAttemptNotTerminal()))
        .returning()
    return row ?? null
}

export async function recordBuildSourceRef(
    db: GlobalDatabase,
    attemptId: string,
    sourceRef: string | null
): Promise<BuildAttemptRow | null> {
    if (sourceRef === null) return null
    const [row] = await db
        .update(buildAttempts)
        .set({ sourceRef, updatedAt: new Date() })
        .where(and(eq(buildAttempts.id, attemptId), buildAttemptNotTerminal()))
        .returning()
    return row ?? null
}

/**
 * Raises the attempt's log cursor. A lower sequence never lowers it: chunks can
 * be written out of order when a slow flush races a newer one.
 */
export async function recordBuildLogSeq(
    db: GlobalDatabase,
    attemptId: string,
    seq: number
): Promise<BuildAttemptRow | null> {
    const [row] = await db
        .update(buildAttempts)
        .set({
            lastLogSeq: sql`greatest(coalesce(${buildAttempts.lastLogSeq}, -1), ${seq})`,
            updatedAt: new Date(),
        })
        .where(and(eq(buildAttempts.id, attemptId), buildAttemptNotTerminal()))
        .returning()
    return row ?? null
}

/** Records that the per-attempt capture budget was hit, so a bounded read is not read as complete. */
export async function markBuildAttemptLogTruncated(
    db: GlobalDatabase,
    attemptId: string
): Promise<void> {
    await db
        .update(buildAttempts)
        .set({
            metadata: sql`coalesce(${buildAttempts.metadata}, '{}'::jsonb) || '{"logTruncated":true}'::jsonb`,
            updatedAt: new Date(),
        })
        .where(and(eq(buildAttempts.id, attemptId), buildAttemptNotTerminal()))
}

export type FinishBuildAttemptInput = {
    readonly state: BuildAttemptTerminalState
    readonly image: string | null
    readonly imageDigest: string | null
    readonly failure: {
        readonly stage: BuildFailureStage
        readonly exitCode: number | null
        readonly reason: string
        readonly logTail: string
    } | null
    readonly startedAt: string | null
    readonly completedAt?: Date
    readonly metadata?: Record<string, unknown> | null
}

/** The ONE terminal write. Returns null when the attempt had already finished. */
export async function finishBuildAttempt(
    db: GlobalDatabase,
    attemptId: string,
    input: FinishBuildAttemptInput
): Promise<BuildAttemptRow | null> {
    const completedAt = input.completedAt ?? new Date()
    const startedAtMs =
        input.startedAt === null ? null : Date.parse(input.startedAt)
    const durationMs =
        startedAtMs === null || Number.isNaN(startedAtMs)
            ? null
            : Math.max(0, completedAt.getTime() - startedAtMs)
    const [row] = await db
        .update(buildAttempts)
        .set({
            state: input.state,
            image: input.image,
            imageDigest: input.imageDigest,
            failureStage: input.failure?.stage ?? null,
            failureExitCode: input.failure?.exitCode ?? null,
            failureReason: input.failure?.reason ?? null,
            failureLogTail: input.failure?.logTail ?? null,
            ...(input.startedAt === null
                ? {}
                : { startedAt: new Date(input.startedAt) }),
            completedAt,
            durationMs,
            ...(input.metadata === undefined || input.metadata === null
                ? {}
                : {
                      metadata: sql`coalesce(${buildAttempts.metadata}, '{}'::jsonb) || ${JSON.stringify(input.metadata)}::jsonb`,
                  }),
            updatedAt: completedAt,
        })
        .where(and(eq(buildAttempts.id, attemptId), buildAttemptNotTerminal()))
        .returning()
    return row ?? null
}

export type BuildArtifactInsert = {
    readonly attemptId: string
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly projectId: string | null
    readonly image: string
    readonly digest: string | null
    readonly digestState: 'recorded' | 'missing'
    readonly digestFailureReason: string | null
    readonly sbom: {
        readonly status: 'generated' | 'unavailable' | 'skipped'
        readonly format: string | null
        readonly generator: string | null
        readonly packageCount: number | null
        readonly documentSha256: string | null
        readonly reason: string | null
        readonly manualCommand: string | null
        readonly document: Record<string, unknown> | null
    }
    readonly provenance: {
        readonly status: 'attested' | 'missing' | 'skipped'
        readonly predicateType: string | null
        readonly documentSha256: string | null
        readonly builder: string | null
        readonly reason: string | null
        readonly manualCommand: string | null
        readonly document: Record<string, unknown> | null
    }
    readonly signature: {
        readonly status: 'verified' | 'failed' | 'skipped' | 'unavailable'
        readonly detail: string | null
    }
}

/** One artifact per attempt: a duplicate write is a no-op, never an update. */
export async function insertBuildArtifact(
    db: GlobalDatabase,
    input: BuildArtifactInsert
) {
    const [row] = await db
        .insert(buildArtifacts)
        .values({
            attemptId: input.attemptId,
            deploymentId: input.deploymentId,
            serviceId: input.serviceId,
            projectId: input.projectId,
            image: input.image,
            digest: input.digest,
            digestState: input.digestState,
            digestFailureReason: input.digestFailureReason,
            sbomStatus: input.sbom.status,
            sbomFormat: input.sbom.format,
            sbomGenerator: input.sbom.generator,
            sbomPackageCount: input.sbom.packageCount,
            sbomDocumentSha256: input.sbom.documentSha256,
            sbomReason: input.sbom.reason,
            sbomManualCommand: input.sbom.manualCommand,
            sbomDocument: input.sbom.document,
            provenanceStatus: input.provenance.status,
            provenancePredicateType: input.provenance.predicateType,
            provenanceDocumentSha256: input.provenance.documentSha256,
            provenanceBuilder: input.provenance.builder,
            provenanceReason: input.provenance.reason,
            provenanceManualCommand: input.provenance.manualCommand,
            provenanceDocument: input.provenance.document,
            signatureStatus: input.signature.status,
            signatureDetail: input.signature.detail,
        })
        .onConflictDoNothing({ target: buildArtifacts.attemptId })
        .returning()
    return row ?? null
}

export type BuildLogChunkAppend = {
    readonly attemptId: string
    readonly seq: number
    readonly lines: readonly {
        readonly seq: number
        readonly at: string
        readonly stream: string
        readonly text: string
        readonly redactions: number
    }[]
    readonly bytes: number
}

/**
 * Persists one bounded chunk and advances the attempt's cursor. A duplicate
 * `(attempt_id, seq)` is ignored: a retried flush must not duplicate lines.
 */
export async function appendBuildLogChunk(
    db: GlobalDatabase,
    input: BuildLogChunkAppend
): Promise<void> {
    await db
        .insert(buildLogChunks)
        .values({
            attemptId: input.attemptId,
            seq: input.seq,
            lines: input.lines,
            bytes: input.bytes,
        })
        .onConflictDoNothing({
            target: [buildLogChunks.attemptId, buildLogChunks.seq],
        })
    await recordBuildLogSeq(db, input.attemptId, input.seq)
}

/**
 * The digest of an image this platform already produced (cache reuse). Null
 * when no earlier artifact recorded one — the caller must not guess a tag.
 */
export async function findRecordedDigestForImage(
    db: GlobalDatabase,
    image: string
): Promise<string | null> {
    const [row] = await db
        .select({ digest: buildArtifacts.digest })
        .from(buildArtifacts)
        .where(
            and(
                eq(buildArtifacts.image, image),
                eq(buildArtifacts.digestState, 'recorded')
            )
        )
        .orderBy(desc(buildArtifacts.createdAt))
        .limit(1)
    return row?.digest ?? null
}
