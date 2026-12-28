import { createHash, randomBytes } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import { runSyncUnwrapped } from '@n0safe-labs/effect-core'

import { resolveManagedGlobalDbUrl } from '@deployer/env'
import type { NodeConfigRow } from '@deployer/node-state'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import type { ManagedServicesShape } from '@deployer/shared/core/modules/managed-services/managed-services.service'
import { writeNodeRecord } from '@deployer/shared/core/modules/mesh/services/node-record.client'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'
import { NodeConfigNotFound } from '@deployer/shared/core/modules/setup/setup.errors'

import type {
    NodeConfigBackfillOutcome,
    NodeConfigBackfillService,
} from '@/modules/node-config-backfill/node-config-backfill.service'
import type { ClusterEntryMode } from '@/modules/setup-cluster/cluster.types'
import type { ClusterOrchestratorService } from '@/modules/setup-cluster/services/cluster-orchestrator.service'
import type { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

/** `postSetupFlags` key holding the operator's dashboard choice. */
const MANAGED_WEB_FLAG = 'setup.managedWeb'

const MAX_BACKFILL_REASON_LENGTH = 300

function boundedBackfillErrorReason(error: unknown): string {
    const raw =
        error instanceof Error
            ? error.message
            : typeof error === 'object' &&
                error !== null &&
                'message' in error &&
                typeof (error as { readonly message?: unknown }).message ===
                    'string'
              ? (error as { readonly message: string }).message
              : typeof error === 'string'
                ? error
                : 'unknown error'
    const cleaned = raw
        .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s"'`]+/gi, '$1***')
        .replace(
            /\b(password|passwd|secret|token|api[_-]?key|authorization|dsn)\b\s*(?:[:=]|\s)\s*[^\s,;]+/gi,
            '$1 ***'
        )
        .replace(/\s+/g, ' ')
        .trim()
    if (cleaned.length === 0) return 'unknown error'
    return cleaned.length > MAX_BACKFILL_REASON_LENGTH
        ? `${cleaned.slice(0, MAX_BACKFILL_REASON_LENGTH)}…`
        : cleaned
}

type SetupChoices = {
    readonly databaseUrl: string | null
    readonly databaseProvisioning?: 'local' | 'external'
    readonly strategy?: 'local' | 'remote'
    readonly swarmConfig?: NodeConfigRow['swarmConfig']
    readonly managedWeb?: 'managed' | 'api-only' | null
    readonly setupState?: NodeConfigRow['setupState']
}

/**
 * The gate that decides when the API may start.
 *
 * ── WHAT THE GATE IS ────────────────────────────────────────────────────────
 * `GET /setup/health` is the compose healthcheck on this app, and compose starts
 * the API *behind* it (`depends_on: setup: service_healthy`). So "setup is
 * healthy" means exactly **"the API may start"** — and this service is the only
 * thing that opens it.
 *
 * ── WHY IT OPENS ON THE TRIGGER, AND AFTER THE SWARM ────────────────────────
 * An earlier design gated on the API's readiness. That is a cycle: compose starts
 * the API behind this healthcheck, so setup cannot wait for the API before
 * reporting healthy. The escape would be starting the API early in a degraded
 * mode — which is the arrangement this refactor deleted.
 *
 * The trigger breaks the cycle, and the SWARM comes first within it:
 *
 *   trigger → swarm → gate opens → API scheduled onto that swarm → ingress
 *
 * The swarm must precede the gate for a mechanical reason: the API's supervisors
 * schedule their services onto the cluster, and a swarm GLOBAL service cannot be
 * created on an engine that is not a swarm. So `open()` does not publish
 * `launching` itself — it converges the engine, and the CLUSTER PIPELINE opens the
 * gate when the engine reports active.
 *
 * ── WHY IT PERSISTS BEFORE CONVERGING ───────────────────────────────────────
 * The gate's meaning is "the API may start", and the API starts by reading
 * `node_config.databaseUrl` and `node_config.swarmConfig`. Converging the engine
 * before those rows exist would build a cluster from defaults the operator never
 * chose. So the choices are written first, then the swarm is converged.
 *
 * ── WHO OWNED THIS BEFORE ───────────────────────────────────────────────────
 * The API did: `SetupDevService` (Phase 0) probed `MANAGED_GLOBAL_DB_*` /
 * `SETUP_DATABASE_URL` and persisted a "setup candidate". That module was
 * never registered in any module graph (nothing imported it), so the candidate
 * was never written on a modern boot — and none of it is needed once setup owns
 * the decision: there is no pre-setup API to feed.
 */
class SetupGateServiceImpl {
    private readonly logger = new Logger('SetupGateService')

    constructor(
        private readonly phases: SetupPhase['Service'],
        private readonly nodeConfig: LocalNodeConfig['Service'],
        private readonly env: EnvService,
        private readonly managed: ManagedServicesShape,
        private readonly cluster: ClusterOrchestratorService['Service'],
        private readonly orchestration: OrchestrationStreamService['Service'],
        private readonly backfill?: Pick<
            NodeConfigBackfillService['Service'],
            'run'
        >
    ) {}

    /**
     * The wizard's trigger payload, retained until the API can receive it.
     *
     * ── WHY THIS IS HELD IN MEMORY AND NOT PERSISTED ────────────────────────
     * The payload carries the operator's admin PASSWORD. `node_config` is a
     * plaintext SQLite file on a shared volume, so writing it there would leave
     * a credential at rest for the lifetime of the install — and the API reads
     * that file on every boot. Holding it in memory keeps the secret in the one
     * place it is needed, for the only window it is needed.
     *
     * The consequence is honest and bounded: if setup dies between the gate
     * opening and the trigger being delivered, the operator re-enters the
     * credentials. That is strictly better than persisting them, and the wizard
     * is already the surface they are looking at.
     */
    private pendingTrigger: unknown = null

    /** Guards the one-time boot decision; `start()` is idempotent. */
    private started = false

    /** The payload the handover must deliver, or `null` when a restart skipped it. */
    triggerPayload(): unknown {
        return this.pendingTrigger
    }

    /**
     * The operator's dashboard choice, or null when they made none.
     *
     * Read by the handover and forwarded to the orchestrator to seed
     * `MANAGED_WEB_APP_ENABLED` on the API task it schedules. `null` is a REAL
     * answer and is deliberately distinct from
     * `false`: it means the wizard never asked (an older client, or a restart
     * where the payload is no longer retained), in which case the deployment's own
     * env default must stand rather than being overridden by an invented "false".
     *
     * Read from the RETAINED payload rather than from `node_config` because this
     * is a deployment-shape decision the API stores in its own `app_config` — the
     * node row is about cluster participation and database provisioning.
     */
    managedWebEnabled(): boolean | null {
        const payload = this.pendingTrigger
        if (typeof payload === 'object' && payload !== null) {
            const selection = (payload as { managedWeb?: unknown }).managedWeb
            if (selection === 'managed') return true
            if (selection === 'api-only') return false
        }
        // A restart loses the in-memory payload. The gate persisted the choice
        // in the node row (see `writeChoices`), so the answer survives it — and
        // `null` still means "never asked", not a silent "off".
        const persisted = runSyncUnwrapped(
            this.nodeConfig.find()
        )?.postSetupFlags
        if (persisted?.[MANAGED_WEB_FLAG] === 'managed') return true
        if (persisted?.[MANAGED_WEB_FLAG] === 'api-only') return false
        return null
    }

    /**
     * Record a dismissed post-setup hint.
     *
     * The orchestrator is the setup writer, so dismissal persists to the local
     * `node_config` row first and then pushes the flags to the agent's
     * projection (best effort). There is no setup-mutability gate: hints are
     * dismissed after setup completes, when the wizard is closed.
     */
    dismissPostSetupHint(hintId: string): Promise<void> {
        const existing = runSyncUnwrapped(this.nodeConfig.find())
        if (existing === null) {
            return Promise.reject(new NodeConfigNotFound({}))
        }
        const flags = {
            ...(existing.postSetupFlags ?? {}),
            [hintId]: 'dismissed',
        }
        const { id: _id, ...rest } = existing
        runSyncUnwrapped(
            this.nodeConfig.upsert({
                ...rest,
                postSetupFlags: flags,
                updatedAt: new Date().toISOString(),
            })
        )
        return Effect.runPromise(
            writeNodeRecord({ postSetupFlags: flags }, { door: 'admin' }).pipe(
                Effect.catch(() => Effect.succeed(null))
            )
        ).then((written) => {
            if (written === null) {
                this.logger.debug(
                    `Post-setup hint ${hintId} dismissed locally; the node agent is unavailable`
                )
            }
        })
    }

    /**
     * Open the gate immediately when setup was already completed by a previous run.
     *
     * ── WHY THIS IS THE SAME CODE PATH AND NOT A SEPARATE "MODE" ──────────────
     * A restart has nothing to collect, so the wizard is not shown — but that is
     * the ONLY difference. Once the gate is open, the machinery is identical: the
     * API starts, provisions the delta (migrations and seed are idempotent), turns
     * green, and setup retargets the ingress and exits.
     *
     * ── WHY `setup_done` IS THE RIGHT FLAG ─────────────────────────────────────
     * It is written by the API, after provisioning actually succeeded. So it
     * means "this node has a working platform", which is exactly the condition
     * under which skipping the wizard is safe. A row that merely has a
     * `databaseUrl` does not qualify — that is an unprovisioned candidate, and
     * skipping the wizard there would leave an empty schema with no one to fix it.
     */
    /**
     * Take the boot decision ONCE, when the setup session is released.
     *
     * ── WHY NOT `onModuleInit` ─────────────────────────────────────────────────
     * The orchestrator starts on every node, configured or not, and in CI with no
     * engine. Deciding at module init meant a configured node with a stale cache
     * could converge the swarm before anything asked for setup. The setup session
     * is the thing that asks, so it calls this explicitly.
     */
    start(): void {
        if (this.started) return
        this.started = true
        this.bootstrap()
    }

    private bootstrap(): void {
        const existing = runSyncUnwrapped(this.nodeConfig.find())

        if (existing?.setupState !== 'setup_done') {
            // Nothing has been collected yet, so the wizard has work to do. The gate
            // stays CLOSED and `open()` is not called: converging the swarm before the
            // operator has chosen how to join would be the auto-founding this ordering
            // exists to prevent.
            this.logger.log(
                existing === null
                    ? 'No previous setup found — the wizard will collect the details'
                    : `Setup state is "${existing.setupState}" — the wizard will collect the details`
            )
            this.phases.record(
                'collecting',
                'Serving the wizard — waiting for the setup details'
            )
            return
        }

        this.logger.log(
            'Setup already completed on this node — converging without the wizard'
        )
        // The same path as a fresh install, minus the collecting step: `open()`
        // converges the swarm from the PERSISTED participation, and the cluster
        // pipeline opens the gate when the engine reports active. Skipping straight
        // to `launching` here would let compose start the API against a swarm that
        // does not exist yet.
        void this.open(undefined)
    }

    /**
     * Open the gate: persist the operator's choices, then converge the SWARM.
     *
     * ── THE ORDER, AND WHY IT IS THIS ORDER ─────────────────────────────────────
     *   1. persist the choices            (so the API finds them when it boots)
     *   2. converge the swarm             (the engine must exist to schedule on)
     *   3. the gate opens                 (cluster success publishes `launching`)
     *   4. the API is started onto it     (compose `depends_on`, or setup in prod)
     *   5. the API converges the ingress  (traefik becomes a swarm GLOBAL service)
     *
     * Step 2 precedes step 3 for a mechanical reason, not a stylistic one: the API's
     * supervisors schedule their services onto the swarm, and a swarm GLOBAL service
     * cannot be created on an engine that is not a swarm. Auto-founding at APP BOOT
     * (what this did before) also broke the opposite case — a node about to join a
     * fleet had already invented a cluster of its own.
     *
     * ── WHY THIS RETURNS IMMEDIATELY ────────────────────────────────────────────
     * Convergence takes seconds (init, membership settle, policy apply). Blocking
     * the HTTP request on it would hold the operator's browser open and make a
     * slow engine look like a hung wizard. Instead the cluster pipeline publishes
     * the phase, and the wizard watches it — the same event-driven contract every
     * other phase uses.
     */
    // Kept `async` for the Promise contract its call sites await; the body is
    // synchronous by design — it persists the choices and hands the swarm
    // convergence off, never blocking the operator's request.
    // eslint-disable-next-line @typescript-eslint/require-await
    async open(input: unknown): Promise<void> {
        if (this.phases.isReady()) {
            // Idempotent: a double-click, a retry after a partial failure, or a
            // replayed request must all converge. Re-persisting is harmless (the write
            // is an upsert) but re-publishing would emit a spurious transition.
            this.logger.log(
                'Gate is already open — keeping the persisted choices'
            )
            return
        }

        // ── WHY A REPEAT RUN DOES NOT RE-PERSIST ──────────────────────────────
        // `node_config` is the single source of truth, and a completed setup has
        // already written it. Overwriting from an EMPTY payload (a restart passes
        // `undefined`) would erase the swarm participation and the database URL
        // the API is about to read — turning a healthy restart into a broken node.
        const completed =
            runSyncUnwrapped(this.nodeConfig.find())?.setupState ===
            'setup_done'
        if (!completed) {
            this.persist(input)
        }

        // Retained for the handover to deliver once the API is reachable. On a
        // restart there is nothing to deliver — the API re-provisions from the
        // persisted row and the idempotency of migrate/seed.
        this.pendingTrigger = completed ? null : input

        // ── STEP 2: THE SWARM — OR NOT, DEPENDING ON THE PROFILE ────────────────
        //
        // ── WHY `dev` DOES NOT TOUCH THE ENGINE AT ALL ───────────────────────────
        // Plain compose `dev` runs NO swarm: compose owns the API as an ordinary
        // container, and the platform's services are compose services. Founding a
        // cluster there would be an unrequested, irreversible side effect on the
        // operator's Docker engine (a node cannot un-init without destroying Raft
        // state), for a profile that never uses it.
        //
        // So the gate opens DIRECTLY in dev. That is the whole difference between
        // the profiles: `dev` is compose end to end, and `prod`
        // go through the swarm because that is what schedules the API.
        //
        // ── WHY `prod` CONVERGES FIRST ───────────────────────────────────────────
        // The API's supervisors schedule their services onto the cluster, and a
        // swarm GLOBAL service cannot be created on an engine that is not a swarm.
        // So the swarm must exist before the gate opens — and the CLUSTER PIPELINE
        // publishes `launching` when the engine reports active, which is why this
        // branch does not publish it itself.
        if (!this.startsCluster()) {
            this.logger.log(
                '🚀 Setup trigger accepted — the gate is open; compose starts the API'
            )
            this.orchestration.snapshot([
                { id: 'start_api', status: 'in_progress' },
                { id: 'await_api_boot', status: 'pending' },
            ])
            this.orchestration.log(
                'start_api',
                'Waiting for the compose-managed API container to come up'
            )

            this.phases.record(
                'launching',
                'Details collected — compose may start the platform API'
            )
            return
        }

        this.logger.log(
            '🚀 Setup trigger accepted — converging the swarm; the gate opens when it is active'
        )
        this.phases.record('clustering', 'Founding the cluster…')
        this.cluster.start(this.entryModeFrom(input))
    }

    /**
     * Whether THIS profile starts a cluster.
     *
     * `SETUP_MODE=prod` means setup owns the API and schedules it onto the swarm,
     * so the swarm is setup's job. In `dev` the API is a compose service and the
     * engine is never touched — see the note in `open()`.
     *
     * Read from the MODE rather than a separate flag on purpose: there is one
     * decision ("who starts the API") and the swarm follows from it. A second flag
     * could disagree with the first, and then the profile would neither converge a
     * cluster nor have one to schedule onto.
     */
    private startsCluster(): boolean {
        return this.env.get('SETUP_MODE') === 'prod'
    }

    /**
     * How this node enters the cluster, from the operator's wizard payload.
     *
     * `found` in both cases, and that is deliberate rather than a stub:
     *
     *   - **local** — the node creates the swarm. This is the only mode setup can
     *     act on, because it needs no external input.
     *   - **remote** — the node will JOIN a fleet, but the join token and the
     *     control-plane addresses come from the TARGET cluster's grant, which the
     *     API obtains via `remoteAuth` during provisioning. Setup does not have
     *     them yet, so it cannot join; it founds the engine so the API has a swarm
     *     to be scheduled on, and the API's own `SwarmBootstrapService.converge()`
     *     LEAVES that lone cluster when it applies the grant's `mode=join`. That
     *     handling is in `SwarmParticipationService.converge()`, which is
     *     deliberately restricted to a lone auto-founded cluster — a single
     *     manager with a single node is by construction this node's own, so no
     *     peer state can be lost.
     *
     * Inventing a join here would mean guessing a token, which is worse than the
     * (already-handled) two-phase case above.
     */
    private entryModeFrom(input: unknown): ClusterEntryMode {
        const swarm =
            typeof input === 'object' && input !== null
                ? (
                      input as {
                          swarm?: { joinToken?: unknown; joinAddrs?: unknown }
                      }
                  ).swarm
                : undefined

        const joinToken =
            typeof swarm?.joinToken === 'string' ? swarm.joinToken.trim() : ''
        const joinAddrs = Array.isArray(swarm?.joinAddrs)
            ? swarm.joinAddrs.filter(
                  (entry): entry is string =>
                      typeof entry === 'string' && entry.length > 0
              )
            : []

        // Only join when the operator's payload carries BOTH pieces. A token without
        // addresses (or the reverse) cannot complete a join, so it is treated as
        // "found" and the API finishes the join from the grant.
        if (joinToken.length > 0 && joinAddrs.length > 0) {
            this.logger.log(
                `Wizard supplied a join target (${joinAddrs.join(', ')})`
            )
            return { kind: 'join', joinToken, remoteAddrs: joinAddrs }
        }

        return { kind: 'found' }
    }

    /**
     * Write the wizard's choices into the shared `node_config` row.
     *
     * ── SINGLE-WRITER RULE ─────────────────────────────────────────────────────
     * Setup is the only writer of this row during onboarding; the API only reads
     * it. That is what makes sharing the SQLite volume safe without a lock — the
     * two processes never write concurrently, because the API does not exist while
     * setup is writing.
     *
     * ── WHY `setupState` STAYS `not_started` ───────────────────────────────────
     * The operator has stated an INTENT, not completed an install. Marking it
     * `setup_done` here would make the API's own provisioning think it had nothing
     * to do — no migrations, no seed, no admin — and would make a retry skip the
     * wizard on a node whose database was never actually built. The API flips it
     * to `setup_done` once provisioning succeeds, which is the only moment it is
     * true.
     */
    private persist(input: unknown): void {
        const existing = runSyncUnwrapped(this.nodeConfig.find())
        const strategy = this.strategyFrom(input, existing)
        // The operator's explicit URL wins; otherwise fall back to a database the
        // compose profile PROVIDED (`MANAGED_GLOBAL_DB_*`) or to one this setup
        // already PROVISIONED (adopted below). All three mean "use this database";
        // only the source differs.
        this.writeChoices({
            databaseUrl:
                this.databaseUrlFrom(input) ?? this.managedDatabaseUrl(),
            strategy,
            swarmConfig: this.swarmConfigFrom(input, existing, strategy),
            managedWeb: this.managedWebFrom(input, existing),
            // The gate opening is the point the choices become an install. The
            // node row says so from here on; `setup_done` is still written only
            // after provisioning succeeds.
            setupState: 'setup_in_progress',
        })
    }

    /**
     * Record a database the ORCHESTRATOR provisioned.
     *
     * The wizard's "provision a database" answer persists `databaseUrl = null`,
     * and the install job cannot create one ("No database to install into: the
     * install job needs a connection string"). So the handover provisions the
     * swarm Postgres itself and writes the URL here — BEFORE the job runs — which
     * is also what makes a retry idempotent: the next run reads this URL instead
     * of minting a second database with a different password.
     *
     * `databaseProvisioning` stays `local`: the platform owns this database (it
     * created it), and the API's global-db supervisor is the thing that adopts
     * such a database rather than treating it as an operator's external one.
     */
    /**
     * The password for the database this setup provisions.
     *
     * DERIVED, never random. Postgres keeps the password it was initialised with,
     * so a fresh value per attempt authenticates against nothing:
     *
     *   password authentication failed for user "deployer"
     *
     * on every retry, while the service, the container and the volume are all
     * healthy. The node's platform secret is the one value that is stable from the
     * first attempt onwards, and hashing it keeps the secret itself out of the
     * connection string.
     */
    databasePassword(): string {
        const ring = runSyncUnwrapped(
            this.nodeConfig
                .ensurePlatformSecret()
                .pipe(Effect.andThen(this.nodeConfig.platformSecretRing()))
        )
        if (ring === null) {
            throw new Error(
                'Cannot provision a database before the node has a platform secret'
            )
        }
        return createHash('sha256')
            .update(`${ring.value}:global-db`)
            .digest('hex')
            .slice(0, 32)
    }

    adoptProvisionedDatabase(databaseUrl: string): void {
        this.writeChoices({
            databaseUrl,
            // Platform-created Postgres: the global-db supervisor owns it.
            databaseProvisioning: 'local',
            setupState: 'setup_in_progress',
        })
        this.logger.log(
            'Database provisioned by setup — the install job will migrate it'
        )
    }

    private writeChoices(choices: SetupChoices): void {
        const existing = runSyncUnwrapped(this.nodeConfig.find())
        const setupState =
            existing?.setupState === 'setup_done'
                ? 'setup_done'
                : (choices.setupState ?? existing?.setupState ?? 'not_started')
        const managedWeb = choices.managedWeb
        const flags =
            managedWeb === undefined || managedWeb === null
                ? existing?.postSetupFlags
                : {
                      ...(existing?.postSetupFlags ?? {}),
                      [MANAGED_WEB_FLAG]: managedWeb,
                  }

        const needsSecret = !existing?.platformSecret
        runSyncUnwrapped(
            this.nodeConfig.upsert({
                nodeId: existing?.nodeId ?? crypto.randomUUID(),
                strategy: choices.strategy ?? existing?.strategy ?? 'local',
                setupState,
                // The first setup write creates the node's platform secret. The
                // repository stores the first database URL plaintext because the
                // column root cannot exist until this row does.
                ...(needsSecret
                    ? {
                          platformSecret: randomBytes(32).toString('hex'),
                          platformSecretUpdatedAt: new Date().toISOString(),
                      }
                    : {}),
                // Cosmetic version stamp: it records which build wrote the row. Left
                // undefined rather than invented — this app does not ship the version
                // resolver (that lives with the API's build metadata), and a made-up
                // value would be worse than an absent one.
                deployerVersion: existing?.deployerVersion,
                // The operator's chosen database. `null` means "provision one for me",
                // which is a legitimate answer — the API's provisioner handles it.
                databaseUrl: choices.databaseUrl,
                // An operator-supplied URL is externally managed; a URL we will provision
                // is not. Recording the distinction here is what stops the API's global-db
                // supervisor from trying to supervise a database it does not own.
                databaseProvisioning:
                    choices.databaseProvisioning ??
                    (choices.databaseUrl === null ? 'local' : 'external'),
                configuredAt: existing?.configuredAt ?? null,
                meshUrlsSnapshot: existing?.meshUrlsSnapshot ?? [],
                peerServiceToken: existing?.peerServiceToken,
                peerServiceTokenExpiresAt: existing?.peerServiceTokenExpiresAt,
                upgradedAtVersion: existing?.upgradedAtVersion,
                // The participation the engine converges from. Persisting it here is
                // what makes a restart reuse the operator's choice instead of
                // inventing a new one from an empty payload.
                swarmConfig:
                    choices.swarmConfig !== undefined
                        ? choices.swarmConfig
                        : (existing?.swarmConfig ?? null),
                postSetupFlags: flags ?? null,
                updatedAt: new Date().toISOString(),
            })
        )

        this.logger.log(
            `Choices persisted (databaseUrl=${choices.databaseUrl === null ? 'provision' : 'provided'}, strategy=${choices.strategy ?? existing?.strategy ?? 'local'})`
        )
        this.triggerBackfill()
    }

    /**
     * Push the just-persisted local row to the node agent so its projection is written. A restart
     * is covered by the boot provider; this covers the first setup in the same process. Best-effort:
     * the admin socket may not exist yet or the agent may be replacing; the boot path retries.
     */
    private triggerBackfill(): void {
        if (this.backfill === undefined) return
        void Effect.runPromise(this.backfill.run()).then(
            (outcome) => {
                this.logBackfillOutcome(outcome)
            },
            (error: unknown) => {
                this.logger.warn(
                    `Node config backfill failed after persisting choices: ${boundedBackfillErrorReason(error)}; boot backfill will retry`
                )
            }
        )
    }

    private logBackfillOutcome(outcome: NodeConfigBackfillOutcome): void {
        if (outcome.status === 'applied') {
            this.logger.log(
                `Node config backfill applied (fields: ${outcome.fields.join(', ')})`
            )
        } else if (outcome.status === 'write-failed') {
            this.logger.warn(
                `Node config backfill write failed (fields: ${outcome.fields.join(', ')})`
            )
        } else if (outcome.status === 'skipped') {
            this.logger.warn(
                `Node config backfill skipped (reason: ${outcome.reason})`
            )
        } else {
            this.logger.debug('Node config backfill noop (fields: none)')
        }
    }

    /** The operator's strategy, or the persisted one, or the only default. */
    private strategyFrom(
        input: unknown,
        existing: NodeConfigRow | null
    ): 'local' | 'remote' {
        const strategy = this.record(input)?.strategy
        if (strategy === 'local' || strategy === 'remote') return strategy
        return existing?.strategy ?? 'local'
    }

    /**
     * Persist the FULL swarm participation before the engine is converged.
     *
     * A restart has no trigger to read from, so reading the persisted row is
     * the only way a retry can join the same cluster instead of founding a new
     * one. `dev` still keeps no swarm config: compose owns the API and the
     * engine is deliberately untouched.
     */
    private swarmConfigFrom(
        input: unknown,
        existing: NodeConfigRow | null,
        strategy: 'local' | 'remote'
    ): NodeConfigRow['swarmConfig'] {
        const payload = this.record(input)
        const swarm =
            this.record(payload?.swarm) ?? this.record(payload?.swarmConfig)
        const existingConfig = existing?.swarmConfig ?? null
        const rawPolicy = swarm?.policy
        const policy: 'auto' | 'manager' | 'worker' =
            rawPolicy === 'manager' || rawPolicy === 'worker'
                ? rawPolicy
                : (existingConfig?.policy ?? 'auto')
        const advertiseAddr =
            this.stringValue(swarm?.advertiseAddr) ??
            existingConfig?.advertiseAddr ??
            null

        if (strategy === 'remote') {
            return {
                mode: 'join',
                policy,
                advertiseAddr,
                joinToken:
                    this.stringValue(swarm?.joinToken) ??
                    this.stringValue(payload?.joinToken) ??
                    existingConfig?.joinToken ??
                    null,
                joinAddrs: this.stringList(swarm?.joinAddrs).length
                    ? this.stringList(swarm?.joinAddrs)
                    : this.stringList(payload?.joinAddrs).length
                      ? this.stringList(payload?.joinAddrs)
                      : (existingConfig?.joinAddrs ?? []),
            }
        }

        if (!this.startsCluster()) {
            return existingConfig
        }

        return {
            mode: 'create',
            policy,
            advertiseAddr,
            joinToken: null,
            joinAddrs: [],
        }
    }

    /** The dashboard choice in the payload, or the one a previous run persisted. */
    private managedWebFrom(
        input: unknown,
        existing: NodeConfigRow | null
    ): 'managed' | 'api-only' | null {
        const selection = this.record(input)?.managedWeb
        if (selection === 'managed' || selection === 'api-only')
            return selection
        const persisted = existing?.postSetupFlags?.[MANAGED_WEB_FLAG]
        return persisted === 'managed' || persisted === 'api-only'
            ? persisted
            : null
    }

    private record(value: unknown): Record<string, unknown> | null {
        return typeof value === 'object' &&
            value !== null &&
            !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : null
    }

    private stringValue(value: unknown): string | null {
        if (typeof value !== 'string') return null
        const trimmed = value.trim()
        return trimmed.length === 0 ? null : trimmed
    }

    private stringList(value: unknown): string[] {
        if (!Array.isArray(value)) return []
        return value.filter(
            (entry): entry is string =>
                typeof entry === 'string' && entry.trim().length > 0
        )
    }

    /**
     * Extract the database URL from the trigger payload.
     *
     * Read defensively but NOT silently coerced: the payload is the wizard's own
     * output, and `existingDatabaseUrl` is optional by contract (`undefined`
     * meaning "provision one"). Anything that is not a non-empty string is treated
     * as absent rather than passed through as a malformed URL, which the API would
     * fail on with a driver error far from the actual mistake.
     */
    private databaseUrlFrom(input: unknown): string | null {
        if (typeof input !== 'object' || input === null) return null
        const candidate = (input as { existingDatabaseUrl?: unknown })
            .existingDatabaseUrl
        if (typeof candidate !== 'string') return null
        const trimmed = candidate.trim()
        return trimmed.length === 0 ? null : trimmed
    }

    /**
     * The database the API should use when the operator PROVIDED nothing.
     *
     * `MANAGED_GLOBAL_DB_*` is how a compose profile hands the platform a
     * Postgres it manages itself (dev does exactly that). It is not an operator
     * choice, so it is not part of the wizard's payload — but it IS the URL the
     * API must read, and this is the one place that knows both.
     *
     * Resolved through the SAME helper the API's pool uses (explicit URL, else the
     * `MANAGED_GLOBAL_DB_*` parts), so a deployment that sets only the parts no
     * longer persists `null` here while the pool connects to a URL built from
     * them — the setup seed and the sign-in would otherwise target two hosts.
     *
     * Returns `null` when nothing is configured, which is the honest answer: the
     * API then provisions its own.
     */
    managedDatabaseUrl(): string | null {
        const managed = this.managed.configFor('globalDb')
        if (managed.enabled) return resolveManagedGlobalDbUrl(managed)

        const url = this.env.get('MANAGED_GLOBAL_DB_URL')
        if (typeof url === 'string' && url.trim().length > 0) return url.trim()

        // A URL this setup already provisioned (and persisted): a RETRY must use
        // it rather than provision a second database. This is also what the
        // handover passes to the install job, so "where setup dials" and "where
        // the tier's `databaseUrl` points" stay the same string.
        const persisted = runSyncUnwrapped(this.nodeConfig.find())?.databaseUrl
        return typeof persisted === 'string' && persisted.trim().length > 0
            ? persisted.trim()
            : null
    }
}

/** The tag: what a module provides and a consumer asks for (`SetupGateService["Service"]` is its type). */
export class SetupGateService extends Context.Service<
    SetupGateService,
    SetupGateServiceImpl
>()('orchestrator/SetupGateService') {
    static readonly live = SetupGateServiceImpl
}
