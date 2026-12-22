import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    islandLastGoodIngressDocumentSchema,
    type IslandLastGoodIngressDocument,
    type IslandLastGoodIngressStatus,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'
import { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    type IslandLastGoodIngressPortShape,
    type IslandLastGoodIngressReadResult,
    type IslandReachabilityPortShape,
    type IslandRosterPortShape,
    type IslandRosterSnapshot,
} from './island-mode.ports'
import { lastGoodIngressFreshness } from './island-mode.rules'

/** Roster snapshot read from the persisted fleet node inventory. */
export class DbIslandRosterPort implements IslandRosterPortShape {
    constructor(private readonly database: GlobalDatabaseServiceShape) {}

    roster() {
        const { database } = this
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const rows = await database.db
                    .select({
                        nodeId: clusterNodes.nodeId,
                        lastSeenAt: clusterNodes.lastSeenAt,
                        status: clusterNodes.status,
                    })
                    .from(clusterNodes)
                signal.throwIfAborted()
                const peerIds: string[] = []
                const peerLastSeen: Record<string, number | null> = {}
                for (const row of rows) {
                    if (row.nodeId.length === 0) continue
                    peerIds.push(row.nodeId)
                    peerLastSeen[row.nodeId] =
                        row.lastSeenAt === null
                            ? null
                            : row.lastSeenAt.getTime()
                }
                return {
                    peerIds,
                    peerLastSeen,
                    quorumRequired: null,
                } satisfies IslandRosterSnapshot
            },
            catch: (cause) =>
                cause instanceof Error
                    ? cause
                    : new Error('The swarm roster could not be read'),
        })
    }
}

/** Reachability derived from fleet inventory health (`healthy && active`). */
export class DbIslandReachabilityPort implements IslandReachabilityPortShape {
    constructor(private readonly database: GlobalDatabaseServiceShape) {}

    reachablePeerIds() {
        const { database } = this
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const rows = await database.db
                    .select({ nodeId: clusterNodes.nodeId })
                    .from(clusterNodes)
                    .where(
                        and(
                            eq(clusterNodes.status, 'active'),
                            eq(clusterNodes.healthy, true)
                        )
                    )
                signal.throwIfAborted()
                return rows
                    .map((row) => row.nodeId)
                    .filter((nodeId) => nodeId.length > 0)
            },
            catch: (cause) =>
                cause instanceof Error
                    ? cause
                    : new Error('The reachability view could not be read'),
        })
    }
}

function safeLaneSegment(lane: string): string {
    const parsed = lane.trim()
    if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(parsed)) {
        return 'default'
    }
    return parsed
}

function absentStatus(
    lane: string,
    reason: string
): IslandLastGoodIngressStatus {
    return {
        lane,
        presence: 'absent',
        freshness: 'unknown',
        savedAt: null,
        contentHash: null,
        source: null,
        generation: null,
        reason,
    }
}

function corruptStatus(
    lane: string,
    reason: string
): IslandLastGoodIngressStatus {
    return {
        lane,
        presence: 'corrupt',
        freshness: 'unknown',
        savedAt: null,
        contentHash: null,
        source: null,
        generation: null,
        reason,
    }
}

/**
 * Durable file-backed last-good ingress cache for fleet-side island reads and
 * writes. Writes are atomic (temp file + rename) and validated against the
 * contract schema before touching disk. The default directory pairs with the
 * node-agent data volume so operators restore/publish the same document.
 */
export class FileIslandLastGoodIngressPort implements IslandLastGoodIngressPortShape {
    private readonly directory: string

    constructor(directory?: string) {
        this.directory =
            directory ??
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime cache directory override, not a build input
            process.env.DEPLOYER_ISLAND_LAST_GOOD_DIR ??
            join(
                process.env.NODE_AGENT_DATA_DIR ?? '.deployer',
                'last-good-ingress'
            )
    }

    private fileFor(lane: string): string {
        return join(this.directory, `${safeLaneSegment(lane)}.json`)
    }

    private writeAtomic(lane: string, document: IslandLastGoodIngressDocument) {
        mkdirSync(this.directory, { recursive: true, mode: 0o700 })
        chmodSync(this.directory, 0o700)
        const path = this.fileFor(lane)
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
        const temp = `${path}.${String(process.pid)}.${String(Date.now())}.tmp`
        try {
            writeFileSync(temp, JSON.stringify(document), {
                mode: 0o600,
                encoding: 'utf8',
            })
            renameSync(temp, path)
        } catch (cause) {
            rmSync(temp, { force: true })
            throw cause
        }
    }

    private inspect(lane: string): {
        readonly status: IslandLastGoodIngressStatus
        readonly document: IslandLastGoodIngressDocument | null
    } {
        const path = this.fileFor(lane)
        if (!existsSync(path)) {
            return {
                status: absentStatus(
                    lane,
                    `No last-good ingress configuration is cached for lane '${lane}'.`
                ),
                document: null,
            }
        }
        try {
            const raw = readFileSync(path, 'utf8')
            const parsedJson: unknown = JSON.parse(raw)
            const parsed =
                islandLastGoodIngressDocumentSchema.safeParse(parsedJson)
            if (!parsed.success) {
                return {
                    status: corruptStatus(
                        lane,
                        'Stored last-good ingress JSON is invalid.'
                    ),
                    document: null,
                }
            }
            const document = parsed.data
            return {
                status: {
                    lane,
                    presence: 'present',
                    freshness: lastGoodIngressFreshness(
                        document.savedAt,
                        Date.now()
                    ),
                    savedAt: document.savedAt,
                    contentHash: document.contentHash,
                    source: document.source,
                    generation: document.generation,
                    reason: null,
                },
                document,
            }
        } catch (cause) {
            return {
                status: corruptStatus(
                    lane,
                    cause instanceof Error
                        ? `The cached last-good ingress file could not be read: ${cause.message}`
                        : 'The cached last-good ingress file could not be read.'
                ),
                document: null,
            }
        }
    }

    read(
        lane: string
    ): Effect.Effect<IslandLastGoodIngressReadResult, unknown> {
        return Effect.sync(() => {
            const inspected = this.inspect(lane)
            return {
                status: inspected.status,
                document: inspected.document,
            }
        })
    }

    write(
        document: IslandLastGoodIngressDocument
    ): Effect.Effect<void, unknown> {
        return Effect.sync(() => {
            const parsed = islandLastGoodIngressDocumentSchema.parse(document)
            this.writeAtomic(parsed.lane, parsed)
        })
    }

    status(lane: string): Effect.Effect<IslandLastGoodIngressStatus, unknown> {
        return Effect.sync(() => this.inspect(lane).status)
    }
}
