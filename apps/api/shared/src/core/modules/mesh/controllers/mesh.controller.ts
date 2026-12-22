import * as crypto from 'node:crypto'

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect, Stream } from 'effect'
import { Client } from 'pg'

import { meshContract } from '@deployer/fleet-contracts'
import {
    accessDeferred,
    accessPublic,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import { NodeConfigRepository } from '@deployer/node-state'
import { SystemMetrics } from '@deployer/system-metrics'

import { ApiEnvironment } from '../../../../config/env/env.service'
import { DEPLOYER_VERSION } from '../../../utils/deployer-version/deployer-version'
import { requireAuth } from '../../auth/orpc/middlewares/middlewares'
import { CoreEventSyncService } from '../../events/services/core-event-sync.service'
import { Mesh } from '../access/mesh.resource'

/**
 * Mesh Controller — what is left of the old mesh control plane: the ping, the node's metrics, the event streams and the
 * node configuration. The nodes, replicas and join tokens are served by fleet's `MeshViewController`, and a joining
 * node is enrolled by its `EnrollmentController`. All handlers but the ping use `requireAuth()`.
 *
 * The catch-all resource dispatcher (`POST /mesh/:entityKey/:methodName`) is
 * implemented separately by `MeshResourceController`.
 */
@Controller()
export class MeshController {
    // ─── PUBLIC: ping (unauthenticated) ───────────────────────────────────

    @Implement(meshContract.ping)
    ping() {
        return procedure(meshContract.ping)
            .use(
                accessPublic(
                    'a node that has no credentials yet must be able to check a peer is reachable'
                )
            )
            .effect(function* () {
                const localNode = localNodeInfo()
                return {
                    ok: true as const,
                    version: localNode.version,
                    advertisedHost: yield* resolveAdvertisedHost(),
                }
            })
    }

    // ─── PUBLIC: node + peers + sessions (requireAuth) ────────────────────

    @Implement(meshContract.getNodeMetrics)
    getNodeMetrics() {
        return procedure(meshContract.getNodeMetrics)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* () {
                const metrics = yield* SystemMetrics
                return yield* metrics.snapshot()
            })
    }

    // ─── PUBLIC: streams (requireAuth) ────────────────────────────────────

    @Implement(meshContract.listEventStreams)
    listEventStreams() {
        return procedure(meshContract.listEventStreams)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const sync = yield* CoreEventSyncService
                return yield* sync.listStreams(input.query)
            })
    }

    @Implement(meshContract.findEventStreamById)
    findEventStreamById() {
        return procedure(meshContract.findEventStreamById)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const sync = yield* CoreEventSyncService
                return yield* sync.getStreamById(input.params.id)
            })
    }

    @Implement(meshContract.subscribeEventStream)
    subscribeEventStream() {
        return procedure(meshContract.subscribeEventStream)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const service = yield* CoreEventSyncService
                // The contract's output is a non-failing stream: a mid-stream failure is a defect,
                // not a rejected procedure (the SSE has already started).
                return service
                    .streamSync({
                        id: input.params.id,
                        replay: input.query.replay,
                        replayLimit: input.query.replayLimit,
                    })
                    .pipe(Stream.orDie)
            })
    }

    @Implement(meshContract.getNodeConfig)
    getNodeConfig() {
        return (
            procedure(meshContract.getNodeConfig)
                .use(requireAuth())
                // The body is optional, so the static middleware cannot take the input; the handler makes the same check.
                .use(
                    accessDeferred(
                        'the optional empty body carries nothing to scope on; the handler checks mesh:read'
                    )
                )
                .effect(function* () {
                    yield* Mesh.require('read')
                    const repository = yield* NodeConfigRepository
                    const row = yield* repository.find()
                    const localNode = localNodeInfo()

                    return {
                        nodeId: row?.nodeId ?? localNode.nodeId,
                        strategy: row?.strategy ?? 'local',
                        meshUrlsSnapshot: row?.meshUrlsSnapshot ?? [],
                        databaseUrl: row?.databaseUrl ?? null,
                        configuredAt: row?.configuredAt ?? null,
                        updatedAt: row?.updatedAt ?? new Date().toISOString(),
                        region: localNode.region,
                        zone: localNode.zone,
                        roles: localNode.roles,
                        version: localNode.version,
                        routingMode: localNode.routingMode,
                        consistencyMode: localNode.consistencyMode,
                        lifecycleState: localNode.lifecycleState,
                        startedAt: localNode.startedAt,
                        lastSeenAt: localNode.lastSeenAt,
                    }
                })
        )
    }

    @Implement(meshContract.updateNodeConfig)
    updateNodeConfig() {
        return procedure(meshContract.updateNodeConfig)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('operate')))
            .effect(function* ({ input }) {
                const repository = yield* NodeConfigRepository
                const now = new Date().toISOString()
                const existing = yield* repository.find()
                const updated = yield* repository.upsert({
                    nodeId:
                        input.nodeId ?? existing?.nodeId ?? crypto.randomUUID(),
                    strategy: input.strategy ?? existing?.strategy ?? 'local',
                    meshUrlsSnapshot:
                        input.meshUrlsSnapshot ??
                        existing?.meshUrlsSnapshot ??
                        [],
                    databaseUrl:
                        input.databaseUrl !== undefined
                            ? input.databaseUrl
                            : (existing?.databaseUrl ?? null),
                    databaseProvisioning:
                        existing?.databaseProvisioning ?? null,
                    configuredAt: existing?.configuredAt ?? null,
                    updatedAt: now,
                    peerServiceToken: existing?.peerServiceToken ?? null,
                    peerServiceTokenExpiresAt:
                        existing?.peerServiceTokenExpiresAt ?? null,
                })

                const localNode = localNodeInfo()

                return {
                    success: true,
                    config: {
                        nodeId: updated.nodeId,
                        strategy: updated.strategy,
                        meshUrlsSnapshot: updated.meshUrlsSnapshot ?? [],
                        databaseUrl: updated.databaseUrl,
                        configuredAt: updated.configuredAt,
                        updatedAt: updated.updatedAt,
                        region: localNode.region,
                        zone: localNode.zone,
                        roles: localNode.roles,
                        version: localNode.version,
                        routingMode: localNode.routingMode,
                        consistencyMode: localNode.consistencyMode,
                        lifecycleState: localNode.lifecycleState,
                        startedAt: localNode.startedAt,
                        lastSeenAt: localNode.lastSeenAt,
                    },
                }
            })
    }

    @Implement(meshContract.testNodeConfigDb)
    testNodeConfigDb() {
        return procedure(meshContract.testNodeConfigDb)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('operate')))
            .effect(function* ({ input }) {
                const client = new Client({
                    connectionString: input.databaseUrl,
                    connectionTimeoutMillis: 5_000,
                })

                // The driver is Promise-based and is NOT an Effect service, so `tryPromise`
                // is what carries its rejection into the effect's error channel. The handler
                // answers `{ connected: false, error }` rather than failing: an unreachable
                // database is the ANSWER this procedure exists to report, not an error of it.
                return yield* Effect.tryPromise({
                    try: async () => {
                        await client.connect()
                        const result = await client.query<{ exists: boolean }>(
                            `SELECT EXISTS (
                                SELECT 1 FROM information_schema.tables
                                WHERE table_schema = 'public' AND table_name = 'user'
                            ) AS exists`
                        )
                        const tableExists = result.rows[0]?.exists ?? false
                        if (!tableExists) {
                            return {
                                connected: true,
                                isNewDatabase: true,
                                error: null,
                            }
                        }
                        const countResult = await client.query<{
                            count: string
                        }>(`SELECT COUNT(*) FROM "user" LIMIT 1`)
                        const userCount = parseInt(
                            countResult.rows[0]?.count ?? '0',
                            10
                        )
                        return {
                            connected: true,
                            isNewDatabase: userCount === 0,
                            error: null,
                        }
                    },
                    catch: (error) =>
                        error instanceof Error
                            ? error
                            : new Error('Unknown connection error'),
                }).pipe(
                    Effect.catch((error) =>
                        Effect.succeed({
                            connected: false,
                            isNewDatabase: null,
                            error: error.message,
                        })
                    ),
                    // `ensuring` runs on success, failure AND interruption, which is what
                    // `finally` was doing — and it also runs when the request is cancelled.
                    Effect.ensuring(
                        Effect.promise(() =>
                            client.end().catch(() => undefined)
                        )
                    )
                )
            })
    }
}

/**
 * A key `ApiEnvironment` types as `string` but answers `undefined` at runtime when unset.
 *
 * Module-level so the `ping` generator can `yield*` it: the environment is an Effect
 * service, and a controller that held it would be the constructor injection this removes.
 */
function resolveAdvertisedHost(): Effect.Effect<
    string | null,
    never,
    ApiEnvironment
> {
    return Effect.gen(function* () {
        const env = yield* ApiEnvironment
        // `APP_URL` is `.optional()` in the schema (a node behind a tunnel has none);
        // `NEXT_PUBLIC_APP_URL` is NOT — it has a local fallback, so it is always a string
        // and needs no guard. Treating the two alike is what made the lint read a dead
        // `??` on both.
        const appUrl = env.get('APP_URL')?.trim() ?? ''
        const candidate =
            appUrl.length > 0 ? appUrl : env.get('NEXT_PUBLIC_APP_URL').trim()
        if (candidate.length === 0) {
            return null
        }
        try {
            // Parsed, not merely trusted: `APP_URL` is operator-supplied, and handing a
            // malformed value to a peer would fail far from the cause.
            return new URL(candidate).toString()
        } catch {
            return null
        }
    })
}

/**
 * What this node says about itself. The platform measures nothing else: the version is
 * the build's, and the node's id is one setup persisted (an unconfigured node has none,
 * so it gets a throwaway one for this answer).
 *
 * Module-level because the handlers are generators: a `this` method would be unreachable
 * from a `function*` that the builder calls unbound.
 */
function localNodeInfo() {
    return {
        nodeId: crypto.randomUUID(),
        version: DEPLOYER_VERSION,
        region: null,
        zone: null,
        roles: null,
        routingMode: null,
        consistencyMode: null,
        lifecycleState: null,
        startedAt: null,
        lastSeenAt: null,
    }
}
