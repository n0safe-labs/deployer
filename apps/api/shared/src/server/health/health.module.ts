import { Controller, Inject, Module, Sse } from '@nestjs/common'
import { Duration, Effect, Schedule, Stream, type Context } from 'effect'
import { from } from 'rxjs'

import { declareModule, serviceLifecycle } from '@deployer/nest-effect'

import { EnvService } from '../../config/env/env.service'
import { authzBootReadiness } from '../../core/authz/boot-invariant'
import { GLOBAL_DATABASE_POOL } from '../../core/modules/database/database-connection'
import { expectedServiceMigrations } from '../../core/modules/database/migrations/service-migrations'
import { LocalEventOutboxDispatcherService } from '../../core/modules/events/outbox/local-event-outbox-dispatcher.service'

import {
    HealthRegistry,
    type HealthIndicatorEntry,
} from './health-registry.service'
import { HealthTransitionSubscriber } from './health-transition-subscriber'
import { DatabaseHealthIndicator } from './indicators/database.indicator'
import { DiskHealthIndicator } from './indicators/disk.indicator'
import { indicatorFor } from './indicators/indicator-result'
import { MemoryHealthIndicator } from './indicators/memory.indicator'
import { MigrationsHealthIndicator } from './indicators/migrations.indicator'
import { RedisHealthIndicator } from './indicators/redis.indicator'

import type { HealthSnapshot, IndicatorResult } from './types'
import type { Observable } from 'rxjs'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

/** The indicator sets a service can ask for by name. */
export const INDICATORS = {
    /** Always safe: nothing external, cannot fail because a peer is down. */
    local: ['memory', 'disk'] as const,
    /** Local + the database, including "has anyone migrated it". */
    database: ['memory', 'disk', 'database', 'migrations'] as const,
    /** The full set. */
    platform: [
        'memory',
        'disk',
        'database',
        'migrations',
        'redis',
        'authz',
    ] as const,
} as const

export type IndicatorSet = keyof typeof INDICATORS

/**
 * Streaming health, over SSE.
 *
 * ── WHY THIS ENDPOINT EXISTS SEPARATELY FROM `/health/ready` ────────────────
 * They answer different questions with different costs:
 *
 *   `/health/ready`  — ONE boolean, for a compose/swarm probe, polled forever.
 *                      Cheap by design: reads the cached snapshot.
 *   `/health/stream` — the FULL picture as it CHANGES, for a human or a UI.
 *                      Carries every indicator's detail and emits only on
 *                      transitions, so a dashboard shows the moment something
 *                      goes down without the server being polled at all.
 *
 * SSE rather than a WebSocket because the flow is one-way (server → client) and
 * SSE reconnects on its own — a WebSocket here would add a handshake, a
 * ping/pong, and reconnection logic to deliver a one-directional feed.
 */
@Controller('health')
export class HealthStreamController {
    constructor(
        @Inject(HealthRegistry)
        private readonly registry: HealthRegistry['Service']
    ) {}

    /**
     * The current full snapshot, on demand.
     *
     * For a UI that opened a page and wants the state immediately, rather than
     * waiting for the next transition.
     *
     * ── WHY AN OBSERVABLE AT THE EDGE ───────────────────────────────────────
     * `@Sse` is Nest's transport and it speaks Observable. The registry is Streams, so
     * the conversion happens HERE, once, for the same reason the browser transport does
     * it: the transport has no Effect runtime of its own.
     */
    @Sse('stream')
    stream(): Observable<{ data: HealthSnapshot | { heartbeat: true } }> {
        // A heartbeat every 15s so a proxy does not close an idle connection, and
        // so the client can tell "nothing changed" from "the stream died".
        //
        // `fromEffectSchedule` runs its effect once IMMEDIATELY, before the first interval. That
        // first value is dropped: the subscriber's first event must be the current snapshot, and a
        // heartbeat means "I have been quiet for a while", which is only true after an interval.
        const heartbeats = Stream.fromEffectSchedule(
            Effect.sync(() => ({ data: { heartbeat: true as const } })),
            Schedule.spaced(Duration.millis(15_000))
        ).pipe(Stream.drop(1))
        // `changes` replays the latest snapshot (the PubSub keeps one), so a client that
        // connects while the platform is DEGRADED sees that immediately — the `startWith`
        // + `switchMap` the RxJS version needed.
        const changes = this.registry.changes.pipe(
            Stream.map((snapshot) => ({ data: snapshot }))
        )

        return from(Stream.toAsyncIterable(Stream.merge(changes, heartbeats)))
    }
}

/**
 * Wires real health indicators and their stream for one app.
 *
 * `forRoot` takes the indicator set because it is a property of the APP: a
 * service that never touches Redis declaring the redis check would be reporting a
 * dependency it does not have, and would go red for it. Naming the set makes
 * that a visible choice in the root module.
 */
@Module({})
export class HealthModule {
    /**
     * Each indicator is an Effect service; the registry is built in a factory, after them, because it reads their
     * entries once at construction.
     *
     * The database-backed checks take the Effect `PgClient` rather than a Drizzle handle, and the injection is
     * OPTIONAL: a service that does not import `DatabaseModule` still gets a registry, and the check reports
     * "no client bound" instead of failing at boot.
     */
    static forRoot(options: { indicators: IndicatorSet }) {
        const names = INDICATORS[options.indicators]
        const client = {
            token: GLOBAL_DATABASE_POOL,
            optional: true as const,
        }

        return declareModule(
            {
                module: HealthModule,
                providers: [
                    {
                        provide: MemoryHealthIndicator,
                        useClass: MemoryHealthIndicator.live,
                    },
                    {
                        provide: DiskHealthIndicator,
                        useClass: DiskHealthIndicator.live,
                    },
                    {
                        provide: RedisHealthIndicator,
                        useClass: RedisHealthIndicator.live,
                    },
                    {
                        provide: DatabaseHealthIndicator,
                        useFactory: (
                            databaseClient: PgClientShape | null | undefined
                        ) => new DatabaseHealthIndicator.live(databaseClient),
                        inject: [client],
                    },
                    {
                        provide: MigrationsHealthIndicator,
                        // A service on its OWN database is ready only when ALL of its migrations are applied, not just one.
                        // The env is an optional injection: a process without it keeps the original rule.
                        useFactory: (
                            databaseClient: PgClientShape | null | undefined,
                            env: EnvService | undefined
                        ) =>
                            new MigrationsHealthIndicator.live(
                                databaseClient,
                                env === undefined
                                    ? undefined
                                    : expectedServiceMigrations({
                                          service: env.get('DB_SERVICE'),
                                      })
                            ),
                        inject: [client, { token: EnvService, optional: true }],
                    },
                    {
                        provide: HealthRegistry,
                        useFactory: (
                            database: DatabaseHealthIndicator['Service'],
                            migrations: MigrationsHealthIndicator['Service'],
                            redis: RedisHealthIndicator['Service'],
                            memory: MemoryHealthIndicator['Service'],
                            disk: DiskHealthIndicator['Service']
                        ): HealthRegistry['Service'] =>
                            new HealthRegistry.live(
                                entriesFor(names, {
                                    database,
                                    migrations,
                                    redis,
                                    memory,
                                    disk,
                                })
                            ),
                        inject: [
                            DatabaseHealthIndicator,
                            MigrationsHealthIndicator,
                            RedisHealthIndicator,
                            MemoryHealthIndicator,
                            DiskHealthIndicator,
                        ],
                    },
                    {
                        // Optional: a service that does not import `EventsModule` still gets the subscriber, and it
                        // logs transitions without publishing them instead of failing the boot.
                        provide: HealthTransitionSubscriber,
                        useFactory: (
                            registry: HealthRegistry['Service'],
                            publisher:
                                | LocalEventOutboxDispatcherService['Service']
                                | undefined
                        ) =>
                            new HealthTransitionSubscriber.live(
                                registry,
                                publisher ?? null
                            ),
                        inject: [
                            HealthRegistry,
                            {
                                token: LocalEventOutboxDispatcherService,
                                optional: true,
                            },
                        ],
                    },
                    // The registry declares its own cadence in its shape (`run`/`onModuleDestroy`); one generic runner binds it.
                    serviceLifecycle(HealthRegistry),
                    serviceLifecycle(HealthTransitionSubscriber),
                ],
                controllers: [HealthStreamController],
                exports: [HealthRegistry, HealthTransitionSubscriber],
            },
            // The claims are what the importer's Effect context is derived from: an empty declaration would make a
            // module that imports `forRoot(...)` contribute nothing, silently, while Nest still resolves it at runtime.
            {
                provides: [
                    MemoryHealthIndicator,
                    DiskHealthIndicator,
                    RedisHealthIndicator,
                    DatabaseHealthIndicator,
                    MigrationsHealthIndicator,
                    HealthRegistry,
                    HealthTransitionSubscriber,
                ],
                exports: [HealthRegistry, HealthTransitionSubscriber],
            }
        )
    }
}

/** Map an indicator name to its entry. */
function entriesFor(
    names: readonly string[],
    indicators: {
        database: DatabaseHealthIndicator['Service']
        migrations: MigrationsHealthIndicator['Service']
        redis: RedisHealthIndicator['Service']
        memory: MemoryHealthIndicator['Service']
        disk: DiskHealthIndicator['Service']
    }
): HealthIndicatorEntry[] {
    const entry = (
        name: string,
        description: string,
        run: () => Effect.Effect<IndicatorResult>
    ): HealthIndicatorEntry => ({
        name,
        description,
        run,
    })

    return names.map((name) => {
        switch (name) {
            case 'database':
                return entry(
                    'database',
                    'Postgres round-trip + server version',
                    () => indicators.database.check()
                )
            case 'migrations':
                return entry(
                    'migrations',
                    'drizzle migration journal has entries',
                    () => indicators.migrations.check()
                )
            case 'redis':
                return entry('redis', 'Redis PING/PONG over the wire', () =>
                    indicators.redis.check()
                )
            case 'memory':
                return entry('memory', 'heap ratio + cgroup ceiling', () =>
                    indicators.memory.check()
                )
            case 'disk':
                return entry('disk', 'free space on the data volume', () =>
                    indicators.disk.check()
                )
            case 'authz':
                // `SEC-081`: identity records the boot invariant (an accessible catalogue with an active owner). A service
                // that never evaluated it reports `up` with `evaluated: false` — an unasked question must not make an
                // unrelated service not-ready — while a recorded violation turns readiness down, which is the point.
                return entry(
                    'authz',
                    'system roles exist and an active owner can administer the platform',
                    () =>
                        Effect.sync(() => {
                            const readiness = authzBootReadiness()
                            if (readiness === null) {
                                return indicatorFor('authz').up({
                                    evaluated: false,
                                })
                            }
                            return readiness.ready
                                ? indicatorFor('authz').up({ evaluated: true })
                                : indicatorFor('authz').down({
                                      evaluated: true,
                                      violations: readiness.violations.map(
                                          (violation) => violation.code
                                      ),
                                  })
                        })
                )
            default:
                // Unreachable for a named set; throwing keeps a typo from becoming a
                // silently missing check.
                throw new Error(`unknown health indicator "${name}"`)
        }
    })
}
