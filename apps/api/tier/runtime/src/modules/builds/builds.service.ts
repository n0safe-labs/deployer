import { Context, Effect, Stream } from 'effect'

import type { BuildAttemptRow } from '@deployer/schema/global/runtime/build-attempt'
import type {
    BuildArtifact,
    BuildArtifactList,
    BuildArtifactListQuery,
    BuildAttempt,
    BuildAttemptList,
    BuildAttemptListQuery,
    BuildLogLine,
    BuildLogs,
} from '@deployer/runtime-contracts/modules/builds'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import {
    ProjectAccessQueryFailed,
} from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectNotFound,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RuntimeForbidden, RuntimeNotFound } from '../../core/runtime.errors'

import { buildLogHub } from './build-log-hub/build-log-hub'
import { buildLogLineOf } from './build-provenance'
import {
    buildArtifactRecord,
    buildAttemptRecord,
    findBuildArtifact,
    findBuildAttempt,
    listBuildArtifacts,
    listBuildAttempts,
    listBuildLogChunks,
    projectIdForDeployment,
    projectIdForService,
} from './builds.repository'

const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const

function toProjectAccessQueryFailed(
    cause: unknown
): ProjectAccessQueryFailed {
    const message =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' && cause !== null && '_tag' in cause
              ? String(cause._tag)
              : String(cause)
    return new ProjectAccessQueryFailed({ message, cause })
}

function assertProjectAccess(
    peerReads: PeerReads | undefined,
    projectId: string,
    requesterId: string,
    allowedRoles: readonly string[]
): Effect.Effect<
    void,
    ProjectAccessQueryFailed | ProjectNotFound | ProjectAccessDenied
> {
    return Effect.gen(function* () {
        const peer = yield* requirePeerReads(peerReads).pipe(
            Effect.mapError(toProjectAccessQueryFailed)
        )
        const { access } = yield* peer
            .call('project', projectInternalReadsContract, (client) =>
                client.projectAccess({ projectId, actorId: requesterId })
            )
            .pipe(Effect.mapError(toProjectAccessQueryFailed))
        if (access === null) {
            return yield* new ProjectNotFound({ projectId })
        }
        const role =
            access.ownerId === requesterId ? 'owner' : access.collaboratorRole
        if (role === null || !allowedRoles.includes(role)) {
            return yield* new ProjectAccessDenied({
                message: 'You do not have permission to perform this action',
                projectId,
            })
        }
    })
}

/** The scope reason the auth middleware prints; membership is proved beside the data. */
export const BUILDS_READ_SCOPE_REASON =
    'the build ledger requires project membership on the attempt, artifact or project it returns'

export type BuildsAccess = {
    readonly requesterId: string
    /** A platform operator may read across tenants; everyone else must prove membership. */
    readonly platformOperator: boolean
}

type PersistedLogLine = {
    readonly seq: number
    readonly at: string
    readonly stream: string
    readonly text: string
    readonly redactions: number
}

function flattenLogRows(
    chunks: readonly {
        readonly lines: readonly PersistedLogLine[]
    }[]
): PersistedLogLine[] {
    return chunks.flatMap((chunk) => [...chunk.lines])
}

export type BuildsServiceShape = {
    readonly listAttempts: (input: {
        readonly query: BuildAttemptListQuery
        readonly access: BuildsAccess
    }) => Effect.Effect<
        BuildAttemptList,
        unknown,
        DatabasePort
    >
    readonly getAttempt: (input: {
        readonly id: string
        readonly access: BuildsAccess
    }) => Effect.Effect<
        BuildAttempt,
        unknown,
        DatabasePort
    >
    readonly getLogs: (input: {
        readonly id: string
        readonly afterSeq: number | undefined
        readonly limit: number
        readonly access: BuildsAccess
    }) => Effect.Effect<
        BuildLogs,
        unknown,
        DatabasePort
    >
    readonly streamLogs: (input: {
        readonly id: string
        readonly afterSeq: number | undefined
        readonly access: BuildsAccess
    }) => Effect.Effect<
        Stream.Stream<BuildLogLine, never>,
        unknown,
        DatabasePort
    >
    readonly listArtifacts: (input: {
        readonly query: BuildArtifactListQuery
        readonly access: BuildsAccess
    }) => Effect.Effect<
        BuildArtifactList,
        unknown,
        DatabasePort
    >
    readonly getArtifact: (input: {
        readonly id: string
        readonly access: BuildsAccess
    }) => Effect.Effect<
        BuildArtifact,
        unknown,
        DatabasePort
    >
}

export class BuildsService extends Context.Service<
    BuildsService,
    BuildsServiceShape
>()('runtime/BuildsService') {
    static readonly live = class BuildsServiceImpl implements BuildsServiceShape {
        constructor(private readonly peer?: PeerReads) {}

        listAttempts(
            input: Parameters<BuildsServiceShape['listAttempts']>[0]
        ): ReturnType<BuildsServiceShape['listAttempts']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const query = input.query
                yield* assertListAccess(query, input.access, peerReads)
                const page = yield* listBuildAttempts(database.db, query)
                return {
                    ...page,
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        getAttempt(
            input: Parameters<BuildsServiceShape['getAttempt']>[0]
        ): ReturnType<BuildsServiceShape['getAttempt']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* findBuildAttempt(database.db, input.id)
                if (row === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Build attempt "${input.id}" was not found`,
                    })
                }
                yield* assertProjectRead(
                    row.projectId,
                    input.access,
                    peerReads
                )
                return buildAttemptRecord(row)
            })
        }

        getLogs(
            input: Parameters<BuildsServiceShape['getLogs']>[0]
        ): ReturnType<BuildsServiceShape['getLogs']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* findBuildAttempt(database.db, input.id)
                if (row === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Build attempt "${input.id}" was not found`,
                    })
                }
                yield* assertProjectRead(
                    row.projectId,
                    input.access,
                    peerReads
                )
                const chunks = yield* listBuildLogChunks(
                    database.db,
                    input.id
                )
                return buildLogsOf(row, flattenLogRows(chunks), input)
            })
        }

        streamLogs(
            input: Parameters<BuildsServiceShape['streamLogs']>[0]
        ): ReturnType<BuildsServiceShape['streamLogs']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* findBuildAttempt(database.db, input.id)
                if (row === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Build attempt "${input.id}" was not found`,
                    })
                }
                yield* assertProjectRead(
                    row.projectId,
                    input.access,
                    peerReads
                )
                const chunks = yield* listBuildLogChunks(
                    database.db,
                    input.id
                )
                const persisted = flattenLogRows(chunks)
                    .filter((line) => line.seq > (input.afterSeq ?? -1))
                    .map((line) => buildLogLineOf(input.id, line))
                if (isTerminal(row)) {
                    return Stream.fromIterable(persisted)
                }
                const lastSeq = persisted.reduce(
                    (highest, line) => Math.max(highest, line.seq),
                    input.afterSeq ?? -1
                )
                // `lastSeq` is the last line already sent; the hub emits STRICTLY
                // after it, so a chunk boundary never duplicates a line.
                const live = yield* buildLogHub.subscribe(input.id, lastSeq)
                return Stream.concat(Stream.fromIterable(persisted), live)
            })
        }

        listArtifacts(
            input: Parameters<BuildsServiceShape['listArtifacts']>[0]
        ): ReturnType<BuildsServiceShape['listArtifacts']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const query = input.query
                yield* assertListAccess(query, input.access, peerReads)
                const page = yield* listBuildArtifacts(database.db, query)
                return {
                    ...page,
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        getArtifact(
            input: Parameters<BuildsServiceShape['getArtifact']>[0]
        ): ReturnType<BuildsServiceShape['getArtifact']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* findBuildArtifact(database.db, input.id)
                if (row === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Build artifact "${input.id}" was not found`,
                    })
                }
                yield* assertProjectRead(
                    row.projectId,
                    input.access,
                    peerReads
                )
                return buildArtifactRecord(row)
            })
        }
    }
}

/** The persisted-history page: exported for the spec that pins afterSeq/limit/truncated paging. */
export function buildLogsOf(
    row: BuildAttemptRow,
    lines: readonly PersistedLogLine[],
    input: { readonly afterSeq: number | undefined; readonly limit: number }
): BuildLogs {
    const after = input.afterSeq ?? -1
    const afterCursor = lines.filter((line) => line.seq > after)
    const page = afterCursor.slice(0, input.limit)
    const last = page[page.length - 1]
    const metadata = row.metadata
    const persistedTruncated =
        typeof metadata === 'object' &&
        metadata !== null &&
        metadata.logTruncated === true
    return {
        attemptId: row.id,
        lines: page.map((line) => ({
            seq: line.seq,
            at: line.at,
            stream:
                line.stream === 'stderr'
                    ? 'stderr'
                    : line.stream === 'stage'
                      ? 'stage'
                      : 'stdout',
            text: line.text,
            redactions: line.redactions,
        })),
        nextSeq: last?.seq ?? (after >= 0 ? after : 0),
        hasMore: afterCursor.length > page.length,
        truncated: persistedTruncated || buildLogHub.isTruncated(row.id),
        totalLines: row.lastLogSeq === null ? 0 : row.lastLogSeq + 1,
        generatedAt: new Date().toISOString(),
    }
}

function isTerminal(row: BuildAttemptRow): boolean {
    return (
        row.state === 'succeeded' ||
        row.state === 'failed' ||
        row.state === 'cancelled' ||
        row.state === 'unavailable'
    )
}

function assertProjectRead(
    projectId: string | null,
    access: BuildsAccess,
    peerReads?: PeerReads
): Effect.Effect<void, unknown> {
    if (projectId === null) {
        return access.platformOperator
            ? Effect.void
            : Effect.fail(
                  new RuntimeForbidden({
                      reason: 'This build record has no project; only a platform operator may read it',
                  })
              )
    }
    if (access.platformOperator) return Effect.void
    return assertProjectAccess(
        peerReads,
        projectId,
        access.requesterId,
        READ_ROLES
    )
}

/**
 * A list without a scope is operator-only, exactly like the database list:
 * returning every tenant's builds would be a data leak, not a convenience.
 */
function assertListAccess(
    query: {
        readonly projectId?: string | undefined
        readonly serviceId?: string | undefined
        readonly deploymentId?: string | undefined
    },
    access: BuildsAccess,
    peerReads?: PeerReads
): Effect.Effect<void, unknown, DatabasePort> {
    if (query.projectId !== undefined) {
        return assertProjectRead(query.projectId, access, peerReads)
    }
    if (query.serviceId !== undefined) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const projectId = yield* projectIdForService(
                database.db,
                query.serviceId ?? '',
                peerReads
            )
            if (projectId === null) {
                return yield* new RuntimeNotFound({
                    reason: `Service "${query.serviceId ?? ''}" was not found`,
                })
            }
            yield* assertProjectRead(projectId, access, peerReads)
        })
    }
    if (query.deploymentId !== undefined) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const projectId = yield* projectIdForDeployment(
                database.db,
                query.deploymentId ?? '',
                peerReads
            )
            if (projectId === null) {
                return yield* new RuntimeNotFound({
                    reason: `Deployment "${query.deploymentId ?? ''}" was not found`,
                })
            }
            yield* assertProjectRead(projectId, access, peerReads)
        })
    }
    return access.platformOperator
        ? Effect.void
        : Effect.fail(
              new RuntimeForbidden({
                  reason: 'Name a project, service or deployment, or ask an operator: this list is not tenant-wide',
              })
          )
}
