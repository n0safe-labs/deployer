import { and, asc, desc, eq, lt, or, type SQL } from 'drizzle-orm'

import {
    buildArtifacts,
    type BuildArtifactRow,
} from '@deployer/schema/global/runtime/build-artifact'
import {
    buildAttempts,
    type BuildAttemptRow,
} from '@deployer/schema/global/runtime/build-attempt'
import {
    buildLogChunks,
    type BuildLogChunkRow,
} from '@deployer/schema/global/runtime/build-log-chunk'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { services } from '@deployer/schema/global/project/deployment'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import type {
    BuildArtifact,
    BuildArtifactListQuery,
    BuildAttempt,
    BuildAttemptListQuery,
} from '@deployer/runtime-contracts/modules/builds'

import {
    BUILD_ATTEMPT_STATES,
    BUILD_FAILURE_STAGES,
    type BuildAttemptState,
    type BuildFailureStage,
} from './attempt-ledger/attempt-ledger'

/**
 * C05 — read side of the build ledger.
 *
 * Plain functions over the Drizzle handle (the controller's service yields
 * `RuntimeDb` around them), so the list/read shapes are unit-testable without
 * a Nest container. Newest first, cursor-paged by `(created_at, id)`.
 */

const iso = (value: Date | string | null): string | null => {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

const attemptStateOf = (value: string): BuildAttemptState =>
    (BUILD_ATTEMPT_STATES as readonly string[]).includes(value)
        ? (value as BuildAttemptState)
        : 'failed'

const failureStageOf = (value: string): BuildFailureStage =>
    (BUILD_FAILURE_STAGES as readonly string[]).includes(value)
        ? (value as BuildFailureStage)
        : 'build'

function buildLimitsOf(
    metadata: BuildAttemptRow['metadata']
): BuildAttempt['buildLimits'] {
    if (
        typeof metadata !== 'object' ||
        metadata === null ||
        typeof metadata.buildLimits !== 'object' ||
        metadata.buildLimits === null
    ) {
        return null
    }
    const raw = metadata.buildLimits as Record<string, unknown>
    const timeoutMs = raw.timeoutMs
    if (
        typeof timeoutMs !== 'number' ||
        !Number.isInteger(timeoutMs) ||
        timeoutMs <= 0
    ) {
        return null
    }
    const cpuCores =
        typeof raw.cpuCores === 'number' &&
        Number.isFinite(raw.cpuCores) &&
        raw.cpuCores > 0
            ? raw.cpuCores
            : null
    const memoryMiB =
        typeof raw.memoryMiB === 'number' &&
        Number.isInteger(raw.memoryMiB) &&
        raw.memoryMiB > 0
            ? raw.memoryMiB
            : null
    return { timeoutMs, cpuCores, memoryMiB }
}

export function buildAttemptRecord(row: BuildAttemptRow): BuildAttempt {
    return {
        id: row.id,
        deploymentId: row.deploymentId,
        serviceId: row.serviceId,
        projectId: row.projectId,
        builder: row.builder,
        builderRequested: row.builderRequested,
        builderReason: row.builderReason,
        state: attemptStateOf(row.state),
        executionMode: row.executionMode === 'remote' ? 'remote' : 'local',
        runnerName: row.runnerName,
        sourceRef: row.sourceRef,
        image: row.image,
        imageDigest: row.imageDigest,
        failure:
            row.failureStage === null
                ? null
                : {
                      stage: failureStageOf(row.failureStage),
                      exitCode: row.failureExitCode,
                      reason: row.failureReason ?? '',
                      logTail: row.failureLogTail ?? '',
                  },
        buildLimits: buildLimitsOf(row.metadata),
        lastLogSeq: row.lastLogSeq,
        startedAt: iso(row.startedAt),
        completedAt: iso(row.completedAt),
        durationMs: row.durationMs,
        createdAt: iso(row.createdAt) ?? new Date(0).toISOString(),
    }
}

export function buildArtifactRecord(row: BuildArtifactRow): BuildArtifact {
    const digestState: BuildArtifact['digestState'] =
        row.digestState === 'recorded' ? 'recorded' : 'missing'
    const sbomStatus: BuildArtifact['sbom']['status'] =
        row.sbomStatus === 'generated'
            ? 'generated'
            : row.sbomStatus === 'skipped'
              ? 'skipped'
              : 'unavailable'
    const provenanceStatus: BuildArtifact['provenance']['status'] =
        row.provenanceStatus === 'attested'
            ? 'attested'
            : row.provenanceStatus === 'skipped'
              ? 'skipped'
              : 'missing'
    const signatureStatus: BuildArtifact['signature']['status'] =
        row.signatureStatus === 'verified'
            ? 'verified'
            : row.signatureStatus === 'failed'
              ? 'failed'
              : row.signatureStatus === 'unavailable'
                ? 'unavailable'
                : 'skipped'
    return {
        id: row.id,
        attemptId: row.attemptId,
        deploymentId: row.deploymentId,
        serviceId: row.serviceId,
        projectId: row.projectId,
        image: row.image,
        digest: row.digest,
        digestState,
        digestFailureReason: row.digestFailureReason,
        sbom: {
            status: sbomStatus,
            format: row.sbomFormat,
            generator: row.sbomGenerator,
            packageCount: row.sbomPackageCount,
            documentSha256: row.sbomDocumentSha256,
            reason: row.sbomReason,
            manualCommand: row.sbomManualCommand,
        },
        provenance: {
            status: provenanceStatus,
            predicateType: row.provenancePredicateType,
            documentSha256: row.provenanceDocumentSha256,
            builder: row.provenanceBuilder,
            reason: row.provenanceReason,
            manualCommand: row.provenanceManualCommand,
        },
        signature: {
            status: signatureStatus,
            detail: row.signatureDetail,
        },
        createdAt: iso(row.createdAt) ?? new Date(0).toISOString(),
    }
}

export function encodeBuildCursor(createdAt: string, id: string): string {
    return Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url')
}

export function decodeBuildCursor(
    cursor: string | undefined
): { readonly createdAt: Date; readonly id: string } | null {
    if (cursor === undefined) return null
    try {
        const decoded = Buffer.from(cursor, 'base64url').toString('utf8')
        const separator = decoded.lastIndexOf('|')
        if (separator === -1) return null
        const at = decoded.slice(0, separator)
        const id = decoded.slice(separator + 1)
        const createdAt = new Date(at)
        if (Number.isNaN(createdAt.getTime()) || id.trim() === '') return null
        return { createdAt, id }
    } catch {
        return null
    }
}

function attemptFilters(
    query: BuildAttemptListQuery,
    cursor: { readonly createdAt: Date; readonly id: string } | null
) {
    const filters: SQL[] = []
    if (query.projectId !== undefined) {
        filters.push(eq(buildAttempts.projectId, query.projectId))
    }
    if (query.serviceId !== undefined) {
        filters.push(eq(buildAttempts.serviceId, query.serviceId))
    }
    if (query.deploymentId !== undefined) {
        filters.push(eq(buildAttempts.deploymentId, query.deploymentId))
    }
    if (query.state !== undefined) {
        filters.push(eq(buildAttempts.state, query.state))
    }
    if (cursor !== null) {
        const cursorFilter = or(
            lt(buildAttempts.createdAt, cursor.createdAt),
            and(
                eq(buildAttempts.createdAt, cursor.createdAt),
                lt(buildAttempts.id, cursor.id)
            )
        )
        if (cursorFilter !== undefined) filters.push(cursorFilter)
    }
    return filters
}

export async function listBuildAttempts(
    db: GlobalDatabase,
    query: BuildAttemptListQuery
): Promise<{
    attempts: BuildAttempt[]
    nextCursor: string | null
    hasMore: boolean
}> {
    const cursor = decodeBuildCursor(query.cursor)
    const filters = attemptFilters(query, cursor)
    const rows = await db
        .select()
        .from(buildAttempts)
        .where(filters.length === 0 ? undefined : and(...filters))
        .orderBy(desc(buildAttempts.createdAt), desc(buildAttempts.id))
        .limit(query.limit + 1)
    const page = rows.slice(0, query.limit)
    const hasMore = rows.length > query.limit
    const last = page[page.length - 1]
    return {
        attempts: page.map(buildAttemptRecord),
        nextCursor:
            hasMore && last !== undefined
                ? encodeBuildCursor(
                      iso(last.createdAt) ?? new Date(0).toISOString(),
                      last.id
                  )
                : null,
        hasMore,
    }
}

export async function findBuildAttempt(
    db: GlobalDatabase,
    id: string
): Promise<BuildAttemptRow | null> {
    const [row] = await db
        .select()
        .from(buildAttempts)
        .where(eq(buildAttempts.id, id))
        .limit(1)
    return row ?? null
}

export async function listBuildArtifacts(
    db: GlobalDatabase,
    query: BuildArtifactListQuery
): Promise<{
    artifacts: BuildArtifact[]
    nextCursor: string | null
    hasMore: boolean
}> {
    const cursor = decodeBuildCursor(query.cursor)
    const filters: SQL[] = []
    if (query.projectId !== undefined) {
        filters.push(eq(buildArtifacts.projectId, query.projectId))
    }
    if (query.serviceId !== undefined) {
        filters.push(eq(buildArtifacts.serviceId, query.serviceId))
    }
    if (query.deploymentId !== undefined) {
        filters.push(eq(buildArtifacts.deploymentId, query.deploymentId))
    }
    if (cursor !== null) {
        const cursorFilter = or(
            lt(buildArtifacts.createdAt, cursor.createdAt),
            and(
                eq(buildArtifacts.createdAt, cursor.createdAt),
                lt(buildArtifacts.id, cursor.id)
            )
        )
        if (cursorFilter !== undefined) filters.push(cursorFilter)
    }
    const rows = await db
        .select()
        .from(buildArtifacts)
        .where(filters.length === 0 ? undefined : and(...filters))
        .orderBy(desc(buildArtifacts.createdAt), desc(buildArtifacts.id))
        .limit(query.limit + 1)
    const page = rows.slice(0, query.limit)
    const hasMore = rows.length > query.limit
    const last = page[page.length - 1]
    return {
        artifacts: page.map(buildArtifactRecord),
        nextCursor:
            hasMore && last !== undefined
                ? encodeBuildCursor(
                      iso(last.createdAt) ?? new Date(0).toISOString(),
                      last.id
                  )
                : null,
        hasMore,
    }
}

export async function findBuildArtifact(
    db: GlobalDatabase,
    id: string
): Promise<BuildArtifactRow | null> {
    const [row] = await db
        .select()
        .from(buildArtifacts)
        .where(eq(buildArtifacts.id, id))
        .limit(1)
    return row ?? null
}

export async function findBuildArtifactByAttempt(
    db: GlobalDatabase,
    attemptId: string
): Promise<BuildArtifactRow | null> {
    const [row] = await db
        .select()
        .from(buildArtifacts)
        .where(eq(buildArtifacts.attemptId, attemptId))
        .limit(1)
    return row ?? null
}

/**
 * Every persisted chunk of one attempt, oldest first. The capture cap (2 MiB)
 * bounds this read; the caller flattens and applies `afterSeq` to LINES,
 * because a chunk's sequence is its first line and the cursor can land inside
 * a chunk.
 */
export async function listBuildLogChunks(
    db: GlobalDatabase,
    attemptId: string
): Promise<BuildLogChunkRow[]> {
    return db
        .select()
        .from(buildLogChunks)
        .where(eq(buildLogChunks.attemptId, attemptId))
        .orderBy(asc(buildLogChunks.seq))
}

/** The project a service belongs to (for a `serviceId`-only list filter). */
export async function projectIdForService(
    db: GlobalDatabase,
    serviceId: string
): Promise<string | null> {
    const [row] = await db
        .select({ projectId: services.projectId })
        .from(services)
        .where(eq(services.id, serviceId))
        .limit(1)
    return row?.projectId ?? null
}

/** The project a deployment belongs to (for a `deploymentId`-only list filter). */
export async function projectIdForDeployment(
    db: GlobalDatabase,
    deploymentId: string
): Promise<string | null> {
    const [row] = await db
        .select({ projectId: services.projectId })
        .from(deployments)
        .innerJoin(services, eq(services.id, deployments.serviceId))
        .where(eq(deployments.id, deploymentId))
        .limit(1)
    return row?.projectId ?? null
}
