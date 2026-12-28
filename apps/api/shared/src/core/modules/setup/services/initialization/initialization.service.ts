import {
    layer as pgClientLayer,
    PgClient as PgClientTag,
} from '@effect/sql-pg/PgClient'
import { Logger } from '@nestjs/common'
import {
    Cause,
    Context,
    Deferred,
    Effect,
    Redacted,
    Schedule,
    Stream,
} from 'effect'

import type { AppLifecycleShape } from '@n0safe-labs/lifecycle'

import type {
    SetupInitializeInput,
    SetupStreamEvent,
    SetupStateSnapshot,
} from '@deployer/contracts-entities'
import type {
    EffectHostShape,
    ServiceLifecycleShape,
} from '@deployer/nest-effect'
import type {
    NodeConfigRepositoryShape,
    NodeConfigRow,
} from '@deployer/node-state'

import type { EnvService } from '../../../../../config/env/env.module'
import type { ManagedServicesShape } from '../../../managed-services'
import {
    databaseEnvOf,
    resolveIdentityDatabaseUrl,
} from '../local-initialization/service-databases'

import {
    DatabaseProbeRefused,
    SetupAlreadyComplete,
    SetupInitializationFailed,
} from '../../setup.errors'
import { assertDatabaseProbeAllowed } from '../../database-probe-policy'
import { SetupStepTracker } from '../../utils/setup-runner.utils'

import type {
    LocalInitializationPorts,
    LocalInitializationServiceShape,
} from '../local-initialization/local-initialization.service'
import type {
    RemoteInitializationPorts,
    RemoteInitializationServiceShape,
} from '../remote-initialization/remote-initialization.service'
import type { SetupEventService } from '../setup-event.service'
import type { EmitEvent } from '../../utils/setup-runner.utils'

export type SetupCompletionStatus = {
    nodeId: string
    connectedAt: Date | null
    databaseUrl: string | null
    strategy: 'local' | 'remote'
}

/**
 * A node is COMPLETE once setup recorded a database URL AND a completion
 * timestamp — the same test `getSetupState` answers. (`setup_done` alone is not
 * enough: an interrupted write can leave the flag without a usable database,
 * and that node must be allowed to run setup again.)
 */
const isSetupComplete = (
    config: NodeConfigRow | null
): config is NodeConfigRow & { configuredAt: string } =>
    Boolean(config?.configuredAt && config.databaseUrl?.trim())

export { databaseProbeRefusal } from '../../database-probe-policy'

type NodeConfigReadFailure = Effect.Error<
    ReturnType<NodeConfigRepositoryShape['find']>
>

export type InitializationServiceShape = ServiceLifecycleShape & {
    /** Checks the node config at boot and, when the node is configured, unblocks everything waiting on setup. Never fails. */
    readonly checkConfigAndEmit: () => Effect.Effect<void>
    readonly getSetupState: () => Effect.Effect<
        SetupStateSnapshot,
        NodeConfigReadFailure
    >
    readonly getNodeStatus: () => Effect.Effect<
        | {
              isConfigured: true
              nodeId: string
              strategy: 'local' | 'remote'
              meshUrlsSnapshot: string[]
              configuredAt: Date
          }
        | {
              isConfigured: false
              nodeId: null
              strategy: null
              meshUrlsSnapshot: string[]
              configuredAt: null
          },
        NodeConfigReadFailure
    >
    /**
     * Refuse a setup MUTATION once this node is configured (SEC-012 / SETUP-002). `/setup/*` is anonymous by design because
     * the wizard runs before any account exists; after completion nothing on it has a reason to run. One implementation,
     * called by every mutating handler.
     */
    readonly assertSetupMutable: () => Effect.Effect<
        void,
        NodeConfigReadFailure | SetupAlreadyComplete
    >
    /**
     * Refuse a database probe the SSRF policy forbids (SEC-012). A hostname is not an address but it becomes one, so the
     * name the operator typed is resolved too.
     */
    readonly assertDatabaseProbeAllowed: (
        databaseUrl: string
    ) => Effect.Effect<void, NodeConfigReadFailure | DatabaseProbeRefused>
    /**
     * Start the initialization in the background and answer at once; live progress comes from `getInitializeStream`. If a
     * run is already going, `{ accepted: false }`. `delivered` is always true here (this is the API's OWN service); it keeps
     * the response shape identical to the SETUP app's proxy, where the trigger can be accepted before the API is reachable.
     */
    readonly triggerInitialize: (
        input: SetupInitializeInput
    ) => Effect.Effect<{ accepted: boolean; delivered: boolean }>
    /**
     * The progress stream, with replay of recent events and a heartbeat merged in (so a quiet window is distinguishable
     * from a dead socket). Safe to call before `triggerInitialize`. A streaming surface: RxJS stays the contract.
     */
    readonly getInitializeStream: () => Stream.Stream<SetupStreamEvent>
    /** Resolves once setup completed (immediately for a node that already is). */
    readonly waitForSetup: () => Effect.Effect<SetupCompletionStatus>
}

/** How often to prove the socket is alive while provisioning is quiet. */
const HEARTBEAT_INTERVAL_MS = 3_000
const HAS_USERS_PROBE_TIMEOUT_MS = 1_500
const HAS_USERS_CACHE_TTL_MS = 30_000

export class InitializationService extends Context.Service<
    InitializationService,
    InitializationServiceShape
>()('shared/InitializationService') {
    /**
     * Every collaborator here is a constructor argument: `run`/`onModuleInit` are lifecycle members, whose
     * channel cannot yield them, and the run also holds per-instance state (the completion deferred,
     * the in-flight run, the users-presence cache).
     */
    static readonly live = class InitializationServiceImpl implements InitializationServiceShape {
        private readonly nodeConfigRepository: NodeConfigRepositoryShape
        private readonly localInitializationService: LocalInitializationServiceShape
        private readonly remoteInitializationService: RemoteInitializationServiceShape
        private readonly setupEventService: Pick<
            SetupEventService,
            'emit' | 'observeProgress$'
        >
        private readonly lifecycle: Pick<
            AppLifecycleShape,
            'markDatabaseProbeNow' | 'markMeshConnectedNow' | 'markReadyNow'
        >
        private readonly host: EffectHostShape
        private readonly env?: EnvService
        private readonly managed?: ManagedServicesShape

        constructor(deps: {
            readonly nodeConfigRepository: NodeConfigRepositoryShape
            readonly localInitializationService: LocalInitializationServiceShape
            readonly remoteInitializationService: RemoteInitializationServiceShape
            readonly setupEventService: Pick<
                SetupEventService,
                'emit' | 'observeProgress$'
            >
            readonly lifecycle: Pick<
                AppLifecycleShape,
                'markDatabaseProbeNow' | 'markMeshConnectedNow' | 'markReadyNow'
            >
            readonly host: EffectHostShape
            readonly env?: EnvService
            readonly managed?: ManagedServicesShape
        }) {
            this.nodeConfigRepository = deps.nodeConfigRepository
            this.localInitializationService = deps.localInitializationService
            this.remoteInitializationService = deps.remoteInitializationService
            this.setupEventService = deps.setupEventService
            this.lifecycle = deps.lifecycle
            this.host = deps.host
            this.env = deps.env
            this.managed = deps.managed
        }

        private readonly logger = new Logger('InitializationService')
        private readonly completed =
            Deferred.makeUnsafe<SetupCompletionStatus>()

        /** Track whether an initialization fiber is currently running. */
        private initializationInProgress = false

        /**
         * Cached knowledge of whether identity_db actually contains users.
         *
         * hasUsers in the snapshot is NOT derived from the config row (that was a hardcoded guess). It is refreshed by a cheap,
         * cached background probe of the "user" table in identity_db whenever the node is configured, and set to true the
         * moment a setup completes (local seeding or remote join). Between boot and the probe landing the value stays
         * optimistically true for a configured node (the common case) — never a false negative that would block sign-in.
         */
        private usersPresence: { known: boolean; checkedAt: number } | null =
            null
        private usersProbe: Deferred.Deferred<void> | null = null

        private readonly readConfig = () => this.nodeConfigRepository.find()

        private readonly NOT_STARTED: SetupStateSnapshot = {
            state: 'not_started',
            needsSetup: true,
            hasUsers: false,
            bootstrapStrategy: null,
            availableStrategies: ['local', 'remote'],
            currentStep: 'choose_strategy',
            progressPercent: 0,
            steps: [
                {
                    id: 'choose_strategy',
                    title: 'Choose bootstrap strategy',
                    status: 'pending',
                },
                {
                    id: 'configure_account',
                    title: 'Configure account',
                    status: 'pending',
                },
            ],
            completedAt: null,
        }

        readonly getSetupState = (): Effect.Effect<
            SetupStateSnapshot,
            NodeConfigReadFailure
        > =>
            this.readConfig().pipe(
                Effect.map((config): SetupStateSnapshot => {
                    // configuredAt without a database URL (or no config) → needs setup.
                    if (!isSetupComplete(config)) return this.NOT_STARTED
                    return {
                        state: 'completed',
                        needsSetup: false,
                        // Truthful — see this.usersPresence. Optimistically true until the background probe resolves; never a false negative.
                        hasUsers: this.usersPresence?.known ?? true,
                        bootstrapStrategy: config.strategy,
                        availableStrategies: ['local', 'remote'],
                        currentStep: null,
                        progressPercent: 100,
                        steps: [],
                        completedAt: new Date(config.configuredAt),
                    }
                })
            )

        readonly getNodeStatus: InitializationServiceShape['getNodeStatus'] =
            () =>
                this.readConfig().pipe(
                    Effect.map((config) =>
                        isSetupComplete(config)
                            ? {
                                  isConfigured: true as const,
                                  nodeId: config.nodeId,
                                  strategy: config.strategy,
                                  meshUrlsSnapshot:
                                      config.meshUrlsSnapshot ?? [],
                                  configuredAt: new Date(config.configuredAt),
                              }
                            : {
                                  isConfigured: false as const,
                                  nodeId: null,
                                  strategy: null,
                                  meshUrlsSnapshot:
                                      config?.meshUrlsSnapshot ?? [],
                                  configuredAt: null,
                              }
                    )
                )

        readonly assertSetupMutable: InitializationServiceShape['assertSetupMutable'] =
            () =>
                this.readConfig().pipe(
                    Effect.flatMap((config) =>
                        isSetupComplete(config)
                            ? Effect.fail(new SetupAlreadyComplete({}))
                            : Effect.void
                    )
                )

        readonly assertDatabaseProbeAllowed: InitializationServiceShape['assertDatabaseProbeAllowed'] =
            (databaseUrl) =>
                this.readConfig().pipe(
                    Effect.flatMap((config) => {
                        const stored = config?.databaseUrl?.trim()
                        return assertDatabaseProbeAllowed(
                            databaseUrl,
                            stored === undefined || stored === ''
                                ? null
                                : stored
                        )
                    })
                )

        // ─── Lifecycle ────────────────────────────────────────────────────────────

        /**
         * Check the SQLite node config and emit completion if the node is configured.
         *
         * This is called from two places:
         * 1. The GLOBAL_DATABASE_POOL factory in GlobalModule (during construction)
         * 2. onModuleInit() (during NestJS this.lifecycle)
         *
         * "Configured" REQUIRES a real database URL. A row with `configuredAt` but
         * an empty `databaseUrl` is a stale/partial write (e.g. an interrupted
         * provisioning attempt) and must NOT unblock dependent modules — the
         * global database is mandatory. Such rows are treated as needing setup so
         * the wizard can re-provision from scratch.
         */
        private runCheckConfig(): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* Effect.result(
                    this.nodeConfigRepository.find()
                )
                if (result._tag === 'Failure') {
                    this.logger.error(
                        'Failed to read node config:',
                        result.failure
                    )
                    return
                }

                const config = result.success
                const storedUrl = config?.databaseUrl?.trim() ?? ''
                if (config?.configuredAt && storedUrl.length > 0) {
                    this.logger.log(
                        '✅ Node already configured — unblocking dependent modules'
                    )
                    yield* this.emitCompleted({
                        nodeId: config.nodeId,
                        connectedAt: new Date(config.configuredAt),
                        databaseUrl: storedUrl,
                        strategy: config.strategy,
                    })
                    // Refresh the real user-presence answer in the background so
                    // hasUsers on /setup/state is truthful shortly after boot. A probe
                    // failure is swallowed: it only keeps the optimistic answer.
                    yield* Effect.forkDetach(
                        this.refreshUserPresence().pipe(
                            Effect.catchCause(() => Effect.void)
                        )
                    ).pipe(Effect.asVoid)
                } else if (config?.configuredAt) {
                    this.logger.warn(
                        '⚠️ Node config has configuredAt but NO database URL — treating as unconfigured (global DB is mandatory)'
                    )
                } else {
                    this.logger.log(
                        '⏳ No config found — setup wizard required'
                    )
                }
            })
        }

        // ─── Public API ───────────────────────────────────────────────────────────

        // ─── Post-setup refusal (SEC-012 / SETUP-002) ─────────────────────────────

        // ─── Trigger + Stream ─────────────────────────────────────────────────────

        /**
         * Start the initialization process in the background.
         *
         * Returns immediately. Live progress can be consumed via
         * `this.buildInitializeStream()`.
         *
         * If an initialization is already running, returns `{ accepted: false }`.
         *
         * `delivered` is always true here: this is the API's OWN service, so the
         * trigger is by definition already in the process that provisions. It exists
         * to keep the response shape identical to the SETUP app's proxy, where the
         * trigger can be accepted while the API is not yet reachable (the handover
         * delivers it later) — one contract, two implementers.
         */
        private startInitialize(input: SetupInitializeInput): {
            accepted: boolean
            delivered: boolean
        } {
            if (this.initializationInProgress) {
                this.logger.warn(
                    'this.startInitialize called but initialization already in progress'
                )
                return { accepted: false, delivered: true }
            }

            this.logger.log(
                `🚀 Starting initialization (strategy=${input.strategy})`
            )

            // One tracker per run — owns the canonical step state. The
            // event service handles the actual emission (buffering,
            // persistence, Subjects).
            const tracker = new SetupStepTracker()

            /**
             * The run's terminal state, so only ONE can ever reach the stream.
             *
             * `runInitialize` emits `completed` and the catch below emits `error`;
             * a failure AFTER provisioning succeeded (the post-run config re-read)
             * used to append a second terminal to the same run — a timeline that
             * says "completed" and then "failed" is unreadable and leaves the
             * wizard choosing which one to believe.
             */
            let terminal: 'completed' | 'error' | null = null
            const emit: EmitEvent = (event) => {
                if (event.type === 'completed' || event.type === 'error') {
                    if (terminal !== null) {
                        this.logger.warn(
                            `Ignoring a second terminal setup event (${event.type}) — this run already ended as ${terminal}`
                        )
                        return
                    }
                    terminal = event.type
                }
                this.setupEventService.emit('progress', {}, event)
            }

            const run = this.runInitialize(input, tracker, emit).pipe(
                Effect.catchCause((cause) => {
                    if (Cause.hasInterruptsOnly(cause)) return Effect.void
                    return Effect.sync(() => {
                        const err = Cause.squash(cause)
                        const message =
                            err instanceof Error ? err.message : String(err)
                        this.logger.error(
                            `❌ Initialization failed: ${message}`
                        )
                        emit(tracker.abortEvent(message))
                    })
                }),
                Effect.ensuring(
                    Effect.sync(() => {
                        this.initializationInProgress = false
                    })
                )
            )

            this.initializationInProgress = true
            // The local/remote flows yield their ports, so they run on the app runtime
            // through the host-owned background fiber rather than the caller's context.
            // Yield once first so a synchronously-failing flow cannot complete before
            // this synchronous trigger returns (the in-progress guard must still hold).
            this.host.fork(
                'setup/initialize',
                Effect.yieldNow.pipe(Effect.andThen(run))
            )

            return { accepted: true, delivered: true }
        }

        /**
         * Subscribe to the initialization event stream.
         * Returns an Observable backed by the core event service's progress channel.
         * Safe to call before `this.startInitialize()` — the event service buffers events
         * and replays them to late subscribers.
         *
         * ── WHY A HEARTBEAT IS MERGED IN ──────────────────────────────────────────
         * Provisioning WAITS on slow work and emits nothing while it does: a swarm
         * service being scheduled, migrations running, a database accepting its first
         * connection. SSE carries no heartbeat of its own, so during those windows
         * the socket delivers no bytes at all — indistinguishable from a DEAD
         * connection.
         *
         * That ambiguity forced the client to choose between two bad options: a long
         * timeout (a dropped connection takes minutes to notice) or a short one
         * (healthy runs get aborted mid-step). A periodic ping removes the ambiguity,
         * so a SHORT client timeout becomes correct and a real drop is retried in
         * seconds.
         *
         * `merge` rather than appending to the event service's own buffer: a
         * heartbeat carries no state, and recording one every few seconds would evict
         * real events from the replay buffer that a reconnecting client depends on.
         */
        private buildInitializeStream(): Stream.Stream<SetupStreamEvent> {
            const heartbeat = Stream.fromEffectSchedule(
                Effect.sync((): SetupStreamEvent => ({
                    type: 'heartbeat' as const,
                    seq: 0,
                    ts: new Date().toISOString(),
                })),
                Schedule.spaced(HEARTBEAT_INTERVAL_MS)
            )

            return Stream.mergeAll(
                [this.setupEventService.observeProgress$(), heartbeat],
                { concurrency: 'unbounded' }
            )
        }

        /**
         * Internal — runs the initialization process, driving a fresh
         * {@link SetupStepTracker} for the run.
         *
         * 1. Emits `step_detail` events for every step in the strategy's
         *    flow definition, so the UI can render placeholders immediately.
         * 2. Dispatches to the local or remote execution path.
         * 3. Emits the terminal `this.completed` event.
         *
         * Step `step_detail` events are emitted automatically by `runStepEffect()`
         * inside each service, so the UI learns about every step dynamically —
         * no hardcoded templates or config-based flow files needed.
         */
        private runInitialize(
            input: SetupInitializeInput,
            tracker: SetupStepTracker,
            emit: EmitEvent
        ): Effect.Effect<
            void,
            SetupInitializationFailed | NodeConfigReadFailure,
            LocalInitializationPorts | RemoteInitializationPorts
        > {
            return Effect.gen({ self: this }, function* () {
                const finish =
                    input.strategy === 'remote'
                        ? yield* this.runRemoteFlow(input, tracker, emit)
                        : yield* this.runLocalFlow(input, tracker, emit)

                // Always emit the terminal this.completed event.
                emit(
                    tracker.finishEvent({
                        nodeId: finish.nodeId,
                        strategy: input.strategy,
                        databaseUrl: finish.databaseUrl,
                    })
                )

                const config = yield* this.nodeConfigRepository.find()
                if (config) {
                    yield* this.emitCompleted({
                        nodeId: config.nodeId,
                        connectedAt: config.configuredAt
                            ? new Date(config.configuredAt)
                            : null,
                        databaseUrl: config.databaseUrl,
                        strategy: input.strategy,
                    })
                }
            })
        }

        private runRemoteFlow(
            input: Extract<SetupInitializeInput, { strategy: 'remote' }>,
            tracker: SetupStepTracker,
            emit: EmitEvent
        ): ReturnType<RemoteInitializationServiceShape['initialize']> {
            // The remote flow yields its ports, so it runs on the app runtime via the host fiber.
            return this.remoteInitializationService.initialize(
                input,
                tracker,
                emit
            )
        }

        private runLocalFlow(
            input: Extract<SetupInitializeInput, { strategy: 'local' }>,
            tracker: SetupStepTracker,
            emit: EmitEvent
        ): ReturnType<LocalInitializationServiceShape['initialize']> {
            return this.localInitializationService.initialize(
                input,
                tracker,
                emit
            )
        }

        // ─── Helpers ──────────────────────────────────────────────────────────────

        /**
         * Refresh the cached user-presence answer for a configured node.
         * Cheap (SELECT EXISTS … LIMIT 1), cached for HAS_USERS_CACHE_TTL_MS,
         * never throws. On probe failure the previous answer is kept (unknown).
         * The auth tables live in identity_db; the global ops database is never probed.
         */
        private refreshUserPresence(): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                const identityDatabaseUrl = this.resolveIdentityUrl()
                if (identityDatabaseUrl === null) return
                const now = Date.now()
                if (
                    this.usersPresence &&
                    now - this.usersPresence.checkedAt < HAS_USERS_CACHE_TTL_MS
                ) {
                    return
                }
                const active = this.usersProbe
                if (active !== null) {
                    yield* Deferred.await(active)
                    return
                }
                const gate = Deferred.makeUnsafe<void>()
                this.usersProbe = gate
                yield* this.probeUsersExist(identityDatabaseUrl).pipe(
                    Effect.tap((found) =>
                        Effect.sync(() => {
                            if (found !== null) {
                                this.usersPresence = {
                                    known: found,
                                    checkedAt: Date.now(),
                                }
                            }
                        })
                    ),
                    Effect.ensuring(
                        Effect.suspend(() => {
                            if (this.usersProbe === gate) this.usersProbe = null
                            return Deferred.succeed(gate, undefined)
                        }).pipe(Effect.asVoid)
                    )
                )
            })
        }

        private resolveIdentityUrl(): string | null {
            if (this.env === undefined || this.managed === undefined) return null
            try {
                return resolveIdentityDatabaseUrl(
                    databaseEnvOf(this.env),
                    this.managed
                )
            } catch {
                return null
            }
        }

        /**
         * SELECT EXISTS … on the "user" table in identity_db. Returns true/false when the DB
         * answers, null when the DB is unreachable (keep the previous answer).
         *
         * Explicit admin-probe boundary: this runs before the global database pool
         * exists, so it opens a scoped one-connection Effect `PgClient` layer; the
         * scope closes it on success, failure or interruption.
         */
        private probeUsersExist(
            databaseUrl: string
        ): Effect.Effect<boolean | null> {
            return Effect.scoped(
                Effect.gen(function* () {
                    const client = yield* PgClientTag
                    const rows = yield* client.unsafe<{ exists: boolean }>(
                        'SELECT EXISTS (SELECT 1 FROM "user" LIMIT 1) AS exists'
                    )
                    return Boolean(rows[0]?.exists)
                }).pipe(
                    Effect.provide(
                        pgClientLayer({
                            url: Redacted.make(databaseUrl),
                            maxConnections: 1,
                            minConnections: 0,
                            connectTimeout: HAS_USERS_PROBE_TIMEOUT_MS,
                            acquireTimeout: HAS_USERS_PROBE_TIMEOUT_MS,
                        })
                    )
                )
            ).pipe(
                Effect.catch(() => Effect.succeed(null)),
                Effect.catchDefect(() => Effect.succeed(null))
            )
        }

        private emitCompleted(
            status: SetupCompletionStatus
        ): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                // A this.completed setup always seeded/joined a DB that has the admin user.
                this.usersPresence = { known: true, checkedAt: Date.now() }
                this.logger.log(
                    `🚀 Setup complete — strategy=${status.strategy} nodeId=${status.nodeId}`
                )

                // ── ADVANCE THE LIFECYCLE: THIS IS WHAT LETS READINESS GO GREEN ────────
                // `BootstrapOrchestratorService.onApplicationBootstrap` runs BEFORE the
                // wizard finishes, so on a FIRST install it sees
                // `setupState !== "setup_done"`, logs "the boot pipeline will run on the
                // next start" and returns early. Nothing re-ran it, so the phase stayed
                // `initialized` forever and TWO readiness indicators failed permanently:
                //
                //   swarm    (setup is not complete — this.lifecycle phase is initialized)
                //   database (no database configured yet)
                //
                // `/health/ready` therefore never returned 200, setup's handover timed
                // out after 300s, and the platform never converged on a first install —
                // which is exactly why a RESTART appeared to fix it (the second boot
                // finds `setup_done` and runs the full pipeline).
                //
                // Publishing both facts here also covers the RESTART path, where setup
                // is already complete and `this.emitCompleted` is what runs first.
                this.lifecycle.markDatabaseProbeNow(
                    status.databaseUrl ?? '',
                    status.databaseUrl !== null
                )
                // The mesh is SETTLED once onboarding is done, even with no peers: a
                // single-node cluster is legitimately "connected" (see the `mesh`
                // indicator). This is the writer that was lost when the old
                // orchestrator was deleted — without it `meshConnected` stayed null and
                // the indicator reported `down` forever.
                this.lifecycle.markMeshConnectedNow(true)
                this.lifecycle.markReadyNow()

                // A Deferred settles once: the second call is a no-op, which is what `complete()` gave us.
                yield* Deferred.succeed(this.completed, status)
            })
        }

        readonly onModuleInit = (): Effect.Effect<void> => this.runCheckConfig()

        readonly checkConfigAndEmit = (): Effect.Effect<void> =>
            this.runCheckConfig()

        readonly triggerInitialize = (
            input: SetupInitializeInput
        ): Effect.Effect<{ accepted: boolean; delivered: boolean }> =>
            Effect.sync(() => this.startInitialize(input))

        readonly getInitializeStream = (): Stream.Stream<SetupStreamEvent> =>
            this.buildInitializeStream()

        readonly waitForSetup = (): Effect.Effect<SetupCompletionStatus> =>
            Deferred.await(this.completed)
    }
}
