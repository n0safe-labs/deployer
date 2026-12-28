import { request as httpRequest } from 'node:http'

import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'
import {
    Observable,
    Subject,
    Subscription,
    catchError,
    concatMap,
    firstValueFrom,
    from,
    of,
    shareReplay,
    takeUntil,
    tap,
} from 'rxjs'

import { isDomainError, runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import { apiServiceName } from '@deployer/env'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import {
    ensureDefaultAdmin,
    type EnsureDefaultAdminResult,
} from '@deployer/shared/core/admin-bootstrap/default-admin.bootstrap'

import type { OrchestratorShape } from '@/modules/orchestrator/orchestrator.service'
import type { SetupCompletionShape } from '@/modules/orchestrator/setup-completion.service'
import type { ServiceDatabaseProvisioner } from '@/modules/service-release/service-database'
import type { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import type { BootstrapIngressService } from '@/modules/setup-ingress/services/bootstrap-ingress.service'
import {
    localInstallPayloadOf,
    resolveInstallDatabaseUrl,
    type LocalInstallPayload,
} from '@/modules/setup-install/install-job/install-job.payload'
import type {
    InstallJobResult,
    InstallJobService,
} from '@/modules/setup-install/install-job/install-job.service'
import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'
import type { SetupGateService } from '@/modules/setup-wizard/setup-gate/setup-gate.service'
import type { WizardStreamService } from '@/modules/setup-wizard/wizard-stream.service'

import type { ApiReadinessWatcherService } from '../api-readiness-watcher/api-readiness-watcher.service'
import type { IngressHandoverService } from '../ingress-handover/ingress-handover.service'
import type { HandoverResult } from '../../handover.types'

/**
 * Drives the handover: wait for the API, retarget the ingress, publish `ready`.
 *
 * ── WHY THIS IS A PIPELINE, NOT A SEQUENCE OF AWAITS ────────────────────────
 * The same reasons as `ClusterOrchestratorService`, and one more that is
 * specific to this phase: the handover has to be RE-RUNNABLE. The plan requires
 * that a failure leaves the platform retryable — setup does not exit, the stream
 * stays open, the operator retries. With a pipeline, retrying is one `next()` on
 * a `Subject` and `concatMap` guarantees the previous attempt is fully settled
 * first; with an imperative script, a retry button would need a mutex, because
 * two overlapping handovers would race on the same two ingress files.
 *
 * ── THE ORDERING INVARIANTS (plan §9.3) ─────────────────────────────────────
 * These are not cosmetic; each one prevents a specific outage:
 *
 *   1. The gate is open (the operator's choices are persisted), so the API may
 *      start — the handover call to the boot authority is what provisions it in
 *      prod.
 *   2. The operator's choices are DELIVERED to the API (`POST /setup/trigger`),
 *      which is what makes it provision. Polling before this would wait for work
 *      nobody had asked for.
 *   3. The API is polled to ready BEFORE the ingress is touched. Swapping
 *      earlier points `api.<host>` at a process that is not serving.
 *   4. `dynamic-api.yml` is retargeted BEFORE anything else, so the hostname is
 *      continuously answerable — it changes BACKEND, never existence.
 *   5. The entry port is RELEASED only after the API is green, so the swarm
 *      incarnation of the ingress can bind it. Holding it would make that
 *      promotion fail with "address already in use" — see
 *      `BootstrapIngressService.releaseEntryPort`.
 *   6. `dynamic-setup.yml` is rewritten BEFORE this app exits, so
 *      `setup.<host>` degrades to the done page rather than a Traefik 404 for an
 *      operator who bookmarked the wizard.
 *   7. `ready` is published last, because it is the signal this app is about to
 *      stop — reporting it early would claim a platform that is not converged.
 *
 * ── WHAT HAPPENS WHEN IT FAILS ──────────────────────────────────────────────
 * Nothing is torn down. The phase goes `failed` with the reason, the wizard
 * shows it, and the operator retries. Every step is idempotent (the orchestrator
 * converges an existing service, the file writes are atomic overwrites), so a
 * retry converges instead of colliding.
 */
class HandoverOrchestratorServiceImpl {
    private readonly logger = new Logger('HandoverOrchestratorService')

    /**
     * Retry trigger. A plain `Subject` for the same reason as the cluster's: a
     * handover START is an edge, and replaying it to a late subscriber would fire
     * a second handover. The RESULT stream below carries the state.
     */
    private readonly attempts$ = new Subject<void>()

    /** Closes the gate subscription and the pipeline on shutdown. */
    private readonly destroyed$ = new Subject<void>()
    private gateSubscription: Subscription | null = null

    /**
     * Transport used to deliver the setup trigger.
     *
     * A FIELD rather than a direct `fetch` call so a spec can drive the retry and
     * rejection paths without a live API. The default is the global `fetch`, which
     * is what runs in production — this is a seam, not a strategy: no second
     * implementation exists, and nothing chooses between them.
     */
    triggerTransport: typeof fetch = fetch

    private readonly results$: Observable<HandoverResult>

    /** Guards the gate subscription; `start()` is idempotent. */
    private started = false

    constructor(
        private readonly readiness: ApiReadinessWatcherService['Service'],
        private readonly ingress: IngressHandoverService['Service'],
        private readonly phase: SetupPhase['Service'],
        private readonly gate: SetupGateService['Service'],
        private readonly bootstrapIngress: BootstrapIngressService['Service'],
        private readonly orchestration: OrchestrationStreamService['Service'],
        private readonly stream: WizardStreamService['Service'],
        private readonly env: EnvService,
        private readonly orchestrator: OrchestratorShape,
        private readonly completion: SetupCompletionShape,
        /**
         * The in-process install service. Absent only where the pipeline has no
         * local payload to install (remote join, restart).
         */
        private readonly installJob?: InstallJobService['Service'],
        /** Split-database provisioner used by the in-process local install path. */
        private readonly provisioner?: ServiceDatabaseProvisioner['Service'],
        /** Test seam for seeding the identity admin; defaults to the shared bootstrap. */
        private readonly seedAdmin: (
            databaseUrl: string,
            options?: {
                readonly email?: string
                readonly password?: string
                readonly name?: string
            }
        ) => Promise<EnsureDefaultAdminResult> = ensureDefaultAdmin
    ) {
        this.results$ = this.attempts$.pipe(
            // Serialised: see the class note. A retry clicked mid-handover QUEUES.
            concatMap(() =>
                from(this.execute()).pipe(
                    catchError((error: unknown) => {
                        // `run()` already converts throwable failures to data; reaching here
                        // means an unexpected fault, so it is converted to the same shape to
                        // keep ONE contract for consumers.
                        const reason =
                            error instanceof Error
                                ? error.message
                                : String(error)
                        this.logger.error(
                            `Handover faulted outside the service: ${reason}`
                        )
                        return of<HandoverResult>({ ok: false, reason })
                    })
                )
            ),
            tap((result) => {
                if (result.ok) {
                    // LAST, and only here: this is what lets compose start api/web.
                    this.phase.record(
                        'ready',
                        `Handed over to ${result.apiBackend}`,
                        { apiReady: true }
                    )
                } else {
                    this.phase.fail(`Handover failed: ${result.reason}`)
                    // On the STREAM too, not just the phase: the phase is read by compose,
                    // the stream is what the operator watches. Without this the step that
                    // actually stopped kept spinning, with no reason and no way forward.
                    this.orchestration.failActive(result.reason)
                }
            }),
            // Tied to this service's lifetime so a shutdown cannot leave the replay
            // buffer holding a reference to a destroyed container.
            takeUntil(this.destroyed$),
            shareReplay({ bufferSize: 1, refCount: false })
        )

        // A pipeline with no subscriber never runs; this is what makes `attempts$`
        // hot so the caller can push and forget.
        this.results$.subscribe({
            error: (error: unknown) => {
                this.logger.error(
                    `Handover pipeline terminated: ${String(error)}`
                )
            },
        })
    }

    /**
     * Start the handover when the GATE OPENS.
     *
     * ── WHY THE GATE AND NOT THE CLUSTER ──────────────────────────────────────
     * This used to subscribe to `cluster.stream$` — "the cluster is active, so
     * start the API". That was correct under the previous design, where the API
     * already existed and only had to be polled.
     *
     * The gate changes what must happen first. In prod, the handover request IS
     * what creates the API's swarm services, so triggering it on cluster success
     * would schedule the API *before* the operator supplied a database — the API
     * would boot with no `databaseUrl`, report not-ready, and sit there consuming
     * a task slot while the wizard was still open.
     *
     * Subscribing to the gate instead makes the handover mean what it says: the
     * details are in `node_config`, so the API may be started and watched. In dev
     * the ordering is enforced by compose (`bff` gates on this app's health),
     * and the orchestrator only advances the phase.
     *
     * `filter`/`distinctUntilChanged` are not needed here: `onEnter` already
     * filters on the target phase and de-duplicates by timestamp, and the gate is
     * published at most once per `launching` transition.
     */
    /**
     * Subscribe to the gate edge, once, when the setup session is released.
     *
     * ── WHY NOT `onModuleInit` ─────────────────────────────────────────────────
     * The orchestrator boots on every node, including a configured one that will
     * never run the handover. Subscribing there is harmless until an edge fires,
     * but it still makes the module do work nobody asked for; `start()` is the
     * explicit entry the session owns.
     */
    start(): void {
        if (this.started) return
        this.started = true
        this.gateSubscription = this.phase
            .onEnter('launching')
            .pipe(takeUntil(this.destroyed$))
            .subscribe(() => {
                this.logger.log('Gate is open — starting the handover pipeline')
                this.attempt()
            })
    }

    /** Release the gate subscription. */
    readonly onModuleDestroy = (): Effect.Effect<void> =>
        Effect.sync(() => {
            this.destroyed$.next()
            this.destroyed$.complete()
            this.gateSubscription?.unsubscribe()
            this.gateSubscription = null
        })

    /** Start (or retry) the handover. Safe while one is running (it queues). */
    attempt(): void {
        this.attempts$.next()
    }

    /** The result stream, for consumers that want to REACT rather than poll. */
    get stream$(): Observable<HandoverResult> {
        return this.results$
    }

    /**
     * The handover itself, in the order the invariants require.
     *
     * THE PHASE VOCABULARY IS LOAD-BEARING, so each step reports the phase that
     * matches what it is actually doing: waiting for the API to provision is
     * `provisioning` (the API is building the platform), and only the ingress
     * swap is `handover` ("the API is green; the ingress is being retargeted" —
     * `setup-phase.types.ts`). Reporting the swap as `handover` while still
     * waiting would make the wizard claim a step it has not reached.
     *
     * Never throws: a handover that cannot complete must leave the operator with a
     * reason and a retry, not a dead process. The failure is returned as data so
     * the pipeline above decides what to publish.
     */
    private async execute(): Promise<HandoverResult> {
        try {
            this.phase.record(
                'provisioning',
                'Requesting the tier from the boot authority…'
            )

            // 1. ASK THE BOOT AUTHORITY TO PROVISION, then hand over.
            //
            //    Provisioning is the orchestrator's job: it converges the tier and only
            //    then advances the phase. The request must come before any probe — in
            //    prod there is nothing to poll until the tier is scheduled. Reached only
            //    once the gate is open, i.e. after the operator's choices are in
            //    `node_config`, which is what the API reads on boot.
            this.orchestration.snapshot([
                { id: 'start_api', status: 'in_progress' },
                { id: 'await_api_boot', status: 'pending' },
            ])
            this.orchestration.log(
                'start_api',
                this.env.get('SETUP_MODE') === 'prod'
                    ? 'Scheduling the API onto the cluster…'
                    : 'Waiting for the compose-managed API container…'
            )

            // ── WHEN THE ORCHESTRATOR INSTALLS, THE INSTALL COMES FIRST ──────────
            // Telling the boot authority "the tier is scheduled" marks the node configured and
            // releases identity, project, runtime and the rest. Each of them reads the schema as soon
            // as it starts (roles, the template catalogue, deployments), so releasing them before the
            // local install has created it made them crash once and restart. It also meant a failed
            // install left the node ALREADY marked configured, with a half-built database, which only
            // the wizard's retry could recover. Run the local install first: the tier then starts
            // against a migrated database, and a failure leaves the node unconfigured, ready to try
            // again. Remote joins and restarts have no local install payload and still deliver their
            // trigger to the API.
            const installPayload = this.installPayload()
            const installResult =
                installPayload === null
                    ? null
                    : await this.runInstallJob(installPayload)

            this.orchestration.log(
                'await_api_boot',
                'Notifying the orchestrator that the tier is scheduled…'
            )
            const notified = await this.notifyOrchestrator()
            if (!notified.ok) return { ok: false, reason: notified.reason }

            // The orchestrator owns the naming rule and the port; setup computes the
            // same backend from the same values, so the ingress and the tier agree.
            const backend = this.apiBackendUrl()

            this.orchestration.log('start_api', `API resolved at ${backend}`)
            this.orchestration.snapshot([
                { id: 'start_api', status: 'completed' },
                { id: 'await_api_boot', status: 'in_progress' },
            ])

            // 2. Point `api.<host>` at it IMMEDIATELY (invariant 2). Doing this before
            //    the API is ready is deliberate: the route then returns the API's own
            //    503, which is truthful and debuggable — whereas leaving the hostname
            //    unrouted would surface as a Traefik 404 that looks like a routing
            //    misconfiguration rather than "not provisioned yet".
            await this.ingress.pointApiAt(backend)

            // 3. WAIT FOR THE API TO ANSWER, then attach its stream.
            //
            //    ── WHY THE TRIGGER COMES AFTER, NOT BEFORE ─────────────────────────
            //    The API boots, finds a `databaseUrl` in `node_config`, connects, and
            //    only provisions the schema when `POST /setup/trigger` arrives. But the
            //    trigger cannot be DELIVERED to a process that is not listening yet,
            //    and the stream cannot be attached either.
            //
            //    So the order is: wait until the API answers → attach its stream (so
            //    the operator sees the API's own boot output) → deliver the trigger →
            //    wait for `ready`. Attaching the stream BEFORE the trigger is what
            //    makes the provisioning progress visible from its first event; doing it
            //    after would miss the beginning of the run.
            //
            //    ── LOCAL INSTALLS ARE IN-PROCESS ─────────────────────────────────────
            //    A local install already ran before the tier was released, above, so
            //    there is no trigger to deliver and no API stream to attach. A remote
            //    join or a restart still delivers its trigger to the API.
            if (installPayload === null) {
                this.orchestration.log(
                    'await_api_boot',
                    'Waiting for the API to start answering…'
                )
                await this.attachStreamWhenReachable()

                // 4. Deliver the operator's choices, which is what makes the API provision.
                this.phase.record(
                    'provisioning',
                    'Handing setup over to the platform API…'
                )
                this.orchestration.log(
                    'await_api_boot',
                    'Delivering the setup trigger to the API…'
                )
                await this.deliverTrigger(backend)
            }

            this.orchestration.snapshot([
                { id: 'await_api_boot', status: 'completed' },
            ])

            this.phase.record(
                'provisioning',
                `Waiting for the API at ${backend} to report ready…`
            )
            const probe = await firstValueFrom(
                this.readiness.waitUntilReady(
                    this.pollIntervalMs(),
                    this.timeoutMs()
                )
            )

            if (!probe.ready) {
                return {
                    ok: false,
                    reason: `the API did not report ready within ${String(this.timeoutMs() / 1000)}s (${probe.reason})`,
                }
            }

            // 5. NOW the swap — and only now, which is what `handover` asserts.
            this.phase.record(
                'handover',
                'The API is ready — retargeting the setup hostname…',
                {
                    apiUp: true,
                    apiReady: true,
                }
            )

            // 5. PROMOTE THE INGRESS — release the port, then prove the NEW ingress
            //    answers before claiming setup is done.
            //
            //    ── WHY THIS IS ITS OWN STEP ON THE WIZARD'S TIMELINE ─────────────
            //    The operator is about to press "Continue to dashboard" while looking
            //    at a page served through an ingress that is being REPLACED. Every
            //    probe that already passed (`/health/ready`, the dashboard route) went
            //    through the OLD bootstrap container. So the moment between "port
            //    released" and "swarm ingress serving" is a window where the only
            //    surface the operator can see fails:
            //
            //      Failed to fetch / Bad Gateway — Traefik is transitioning
            //
            //    and a reload in that same window leaves them on a dead URL. Reporting
            //    it as a step means the wizard shows the transition happening instead
            //    of stamping success across it, which is also what lets the Continue
            //    button stay disabled until the swap is genuinely complete.
            this.orchestration.snapshot([
                { id: 'start_api', status: 'completed' },
                { id: 'await_api_boot', status: 'completed' },
                { id: 'promote_ingress', status: 'in_progress' },
            ])
            this.orchestration.log(
                'promote_ingress',
                "Releasing the entry port so the cluster's ingress can bind it"
            )

            // 5a. RELEASE THE ENTRY PORT, so the swarm incarnation of the ingress can
            //    bind it. The port is a HOST port and only one process can hold it, so
            //    the bootstrap container must let go before the API's supervisor can
            //    promote Traefik to a GLOBAL swarm service — otherwise that promotion
            //    fails with "address already in use".
            //
            //    SAFE HERE, and the position is load-bearing: the API is already green
            //    (step 3 polled `/health/ready`), so `api.<host>` cannot be pointed at
            //    a process that is not serving; and the wizard's SSE stream terminates
            //    at THIS app rather than through the entry port, so no live browser
            //    connection traverses the port being handed over.
            //
            //    The service restores the container if the swarm ingress does not
            //    claim the port in time, so a slow task start leaves the platform
            //    reachable and the handover retryable instead of stranding it.
            const released = await this.bootstrapIngress.releaseEntryPort()
            if (!released) {
                return {
                    ok: false,
                    reason: 'the swarm ingress did not claim the entry port — the bootstrap container was restored so the platform stays reachable; retry once the cluster has a running ingress task',
                }
            }

            // 5b. PROVE THE NEW INGRESS SERVES, through the port it just took over.
            //
            //    A running task is not the same as a working entry point: the swarm
            //    Traefik has to load the config volume and publish its routers before
            //    it answers, and until then a request through `:80` gets a connection
            //    error or an empty router table. That is precisely the window the
            //    operator would hit by pressing Continue, so it is checked HERE rather
            //    than discovered by them.
            //
            //    This runs from INSIDE setup, which is off the entry port, so it keeps
            //    working while the ingress is being replaced — the reason this check is
            //    possible at all.
            this.orchestration.log(
                'promote_ingress',
                'Waiting for the cluster ingress to route the API…'
            )
            const serving =
                await this.bootstrapIngress.waitForEntryPointToServe(
                    this.ingress.apiHostname()
                )
            if (!serving) {
                return {
                    ok: false,
                    reason: 'the swarm ingress took the entry port but is not routing the API yet — the platform is up, so retry the handover to finish the switch',
                }
            }
            this.orchestration.log(
                'promote_ingress',
                'The cluster ingress is routing the API on the entry port'
            )

            // 6. IF THE OPERATOR ASKED FOR A DASHBOARD, WAIT UNTIL IT ANSWERS.
            //
            //    The managed web app is a swarm service the API spawns, and its ROUTE
            //    is published by the API's config refresher — neither of which is
            //    finished just because the API reports ready. Without this wait setup
            //    declared success while `web.<host>` had no router yet, so the
            //    operator's first click landed on a Traefik 404:
            //
            //      web.deployer.localhost  -> 404 Not Found   (no router published)
            //      api.deployer.localhost  -> 200 OK
            //
            //    Only when a dashboard was REQUESTED: an API-only install has no web
            //    surface, and waiting for one would stall onboarding forever on a
            //    configuration the operator deliberately chose.
            // Reported on `promote_ingress`, which is still in progress: `await_api_boot`
            // was completed above, and logging onto a finished step reads as output from
            // something that is over.
            this.orchestration.log(
                'promote_ingress',
                'Waiting for the dashboard to be routed by the cluster ingress…'
            )
            const webReady = await this.waitForWebApp()
            if (!webReady.ok) {
                return { ok: false, reason: webReady.reason }
            }
            this.orchestration.log(
                'promote_ingress',
                webReady.reason === 'no dashboard requested'
                    ? 'No dashboard requested — only the API is routed'
                    : `The dashboard is routed (${webReady.reason})`
            )

            // 7. `setup.<host>` now serves the API's done page (invariant 3).
            await this.ingress.pointSetupAtDonePage(backend)

            // The ingress swap is COMPLETE: the new incarnation owns the port and has
            // answered through it. Reported last so the wizard only marks the step done
            // once the operator's next click can actually succeed.
            this.orchestration.snapshot([
                { id: 'start_api', status: 'completed' },
                { id: 'await_api_boot', status: 'completed' },
                { id: 'promote_ingress', status: 'completed' },
            ])

            // The terminal comes LAST: the install's `completed` used to be emitted
            // before the node was marked configured and before the ingress swap — so
            // the operator was told setup finished while `api.<host>` could still be
            // served by the old ingress.
            if (installResult !== null) {
                this.installJob?.complete(installResult)
            }

            return { ok: true, apiBackend: backend }
        } catch (error: unknown) {
            const reason =
                error instanceof Error ? error.message : String(error)
            this.logger.error(`Handover failed: ${reason}`)
            return { ok: false, reason }
        }
    }

    /**
     * Wait until the dashboard is routed, when the operator asked for one.
     *
     * ── WHY THIS IS A HANDOVER STEP AND NOT A READINESS INDICATOR ────────────
     * The API's own readiness deliberately EXEMPTS a not-yet-routed web (see
     * `readiness.indicators.ts`): the handover is what publishes the route, so
     * requiring it first would deadlock. That exemption is correct for the API's
     * `/health/ready` — but it leaves NOBODY checking the thing the operator is
     * about to click. This step is that check, and it runs on the one side that
     * can afford to wait: setup, after the API is green and the entry port is
     * released.
     *
     * Probes the INGRESS by its service name with the browser's `Host` header,
     * because `web.<host>` does not resolve inside the setup container — the same
     * reason the API's own probe works this way.
     *
     * A timeout is reported as a FAILURE rather than ignored: the whole point is
     * not to hand the operator a URL that does not answer. Setup stays up and the
     * handover stays retryable.
     */
    private async waitForWebApp(): Promise<{ ok: boolean; reason: string }> {
        const hostname = this.ingress.webHostname()
        const prefix = this.env.get('DEPLOYER_PREFIX')
        // ── BOTH INGRESS NAMES, NOT JUST THE SWARM ONE ──────────────────────────
        // This hardcoded `deployer-traefik`. A compose-owned profile (`dev:services`)
        // runs the ingress as a compose service named `traefik`, so the swarm name
        // does not resolve there and the wait reported:
        //
        //   the dashboard was requested but web.deployer.localhost is not
        //   answering yet (the ingress is not reachable
        //   (getaddrinfo ENOTFOUND deployer-traefik))
        //
        // That failure is STICKY (`failed` blocks every later phase), so the setup
        // gate stayed 503 — which in turn held `svc-*` in their entrypoint wait,
        // which made the BFF's fan-out hit ECONNREFUSED and returned 500 to the
        // browser on every analytics call. One wrong hostname, four layers down.
        //
        // Same fix as `BootstrapIngressService.probeRoutedThroughEntryPort`: try the
        // swarm service first (correct when swarm owns the ingress) and the compose
        // service second (correct when compose does).
        const ingresses = [
            prefix === '' ? 'deployer-traefik' : `deployer-traefik-${prefix}`,
            'traefik',
        ]

        // `managedWebEnabled()` is the flag that says "the operator wants a dashboard".
        // A compose profile that DECLARES its web container (`DEPLOYER_WEB_TARGET`)
        // wants one too, and it never sets that flag — so the wait was skipped there
        // and the route could go unverified.
        //
        // `managedWebEnabled()` answers `boolean | null` (null = never asked), so this
        // is a truthiness OR, not a nullish fallback: `??` would skip the target check
        // whenever the flag is `false`.
        const wantsDashboard =
            // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- boolean truthiness OR: `??` would skip the target check when the flag is false
            this.gate.managedWebEnabled() ||
            (this.env.get('DEPLOYER_WEB_TARGET')?.trim() ?? '') !== ''
        if (!wantsDashboard) {
            this.logger.log(
                'No dashboard requested — skipping the web readiness wait'
            )
            return { ok: true, reason: 'no dashboard requested' }
        }

        const deadline = Date.now() + this.timeoutMs()
        let lastReason = 'the dashboard never answered'

        while (Date.now() < deadline) {
            for (const ingress of ingresses) {
                const attempt = await this.probeWebRoute(ingress, hostname)
                if (attempt.ok) {
                    this.logger.log(
                        `Dashboard reachable — ${hostname} is routed via ${ingress}`
                    )
                    return { ok: true, reason: attempt.reason }
                }
                lastReason = attempt.reason
            }
            await new Promise((resolve) =>
                setTimeout(resolve, this.pollIntervalMs())
            )
        }

        return {
            ok: false,
            reason: `the dashboard was requested but ${hostname} is not answering yet (${lastReason})`,
        }
    }

    /** One dashboard reachability probe, against the ingress on the overlay. */
    private async probeWebRoute(
        ingress: string,
        hostname: string
    ): Promise<{ ok: boolean; reason: string }> {
        return await new Promise<{ ok: boolean; reason: string }>((resolve) => {
            let settled = false
            const finish = (result: { ok: boolean; reason: string }): void => {
                if (settled) return
                settled = true
                resolve(result)
            }

            const request = httpRequest(
                {
                    hostname: ingress,
                    port: 80,
                    path: '/',
                    method: 'GET',
                    headers: { host: hostname },
                },
                (response) => {
                    const status = response.statusCode ?? 0
                    const contentType = response.headers['content-type'] ?? ''
                    response.resume()
                    // Traefik answers its OWN 404s as plain text; the web app's are HTML.
                    // That distinction is what separates "no router yet" from a routed
                    // response the app happens to dislike.
                    if (status === 404 && contentType.includes('text/plain')) {
                        finish({
                            ok: false,
                            reason: 'the ingress has no router for the dashboard yet',
                        })
                        return
                    }
                    if (status >= 500) {
                        finish({
                            ok: false,
                            reason: `the dashboard backend answered ${String(status)}`,
                        })
                        return
                    }
                    finish({ ok: true, reason: `routed (${String(status)})` })
                }
            )

            request.setTimeout(5_000, () => {
                request.destroy()
                finish({
                    ok: false,
                    reason: 'the ingress did not answer within 5000ms',
                })
            })
            request.on('error', (error: Error) => {
                finish({
                    ok: false,
                    reason: `the ingress is not reachable (${error.message})`,
                })
            })
            request.end()
        })
    }

    /**
     * Where the API answers once the orchestrator has provisioned.
     *
     * Prod: the swarm service name the orchestrator registered (`svc-bff`) on
     * `SETUP_API_PORT` — the same two values the orchestrator schedules with.
     * Dev: compose owns the API, so the configured address IS the backend.
     */
    private apiBackendUrl(): string {
        if (this.env.get('SETUP_MODE') === 'prod') {
            const name = apiServiceName('bff', this.env.get('DEPLOYER_PREFIX'))
            return `http://${name}:${String(this.env.get('SETUP_API_PORT'))}`
        }

        const configured = this.env.get('SETUP_API_URL')
        if (configured === undefined || configured.length === 0) {
            throw new Error(
                'SETUP_MODE=dev requires SETUP_API_URL (compose owns the BFF in dev)'
            )
        }
        return configured.replace(/\/+$/, '')
    }

    /**
     * The admin and database choice to install locally, or `null` when the API
     * still does the install: the trigger is not a local install (a restart holds
     * no payload; a remote join has no database to build).
     */
    private installPayload(): LocalInstallPayload | null {
        return localInstallPayloadOf(this.gate.triggerPayload())
    }

    /**
     * Provision the split platform databases and first admin for a local
     * install, on this node's timeline.
     *
     * A failure throws with the reason, which `execute()` turns into the
     * handover's failure — the same path a rejected trigger takes — so the
     * wizard offers its existing retry. Nothing is torn down: the steps are
     * resumable and the gate keeps the payload in memory for the retry.
     */
    private async runInstallJob(
        payload: LocalInstallPayload
    ): Promise<InstallJobResult> {
        const installJob = this.installJob
        if (installJob === undefined) {
            throw new Error('The install job is not available')
        }
        const provisioner = this.provisioner
        if (provisioner === undefined) {
            throw new Error('The service database provisioner is not available')
        }

        // ── WHERE THE DATABASE COMES FROM ────────────────────────────────────
        // An operator URL or a deployment-managed one is used as given. Neither
        // is present when the operator answered "provision a database": then setup
        // creates it (it holds the engine), records the URL in `node_config` FIRST
        // so the tier and a retry both read the same string, and only then migrates
        // it. Without this, that answer failed at
        //
        //   No database to install into
        //
        // and left the node `setup_done` with an empty `database_url`.
        let databaseUrl: string
        try {
            databaseUrl = resolveInstallDatabaseUrl({
                managedUrl: this.gate.managedDatabaseUrl(),
                explicitUrl: payload.existingDatabaseUrl,
            })
        } catch {
            this.orchestration.log(
                'await_api_boot',
                'No database supplied — provisioning one on the cluster…'
            )
            databaseUrl = await installJob.ensureDatabase(
                this.gate.databasePassword()
            )
            this.gate.adoptProvisionedDatabase(databaseUrl)
        }

        this.phase.record(
            'provisioning',
            'Provisioning split service databases and the first administrator…'
        )
        this.orchestration.log(
            'await_api_boot',
            'Provisioning split service databases and the first administrator…'
        )
        const result = await installJob.runLocalProvisioning(
            {
                databaseUrl,
                adminName: payload.adminName,
                adminEmail: payload.adminEmail,
                adminPassword: payload.adminPassword,
            },
            {
                migrate: async () => {
                    const bootstrapped = await runPromiseUnwrapped(
                        provisioner.bootstrap()
                    )
                    if (bootstrapped.skipped) {
                        throw new Error(
                            'Could not provision split service databases: no node configuration row is persisted'
                        )
                    }
                    const migrateGlobalOpsBaseline =
                        provisioner.migrateGlobalOpsBaseline
                    if (migrateGlobalOpsBaseline === undefined) {
                        throw new Error(
                            'The service database provisioner does not support global ops migrations'
                        )
                    }
                    await runPromiseUnwrapped(
                        migrateGlobalOpsBaseline(databaseUrl)
                    )
                },
                seed: async () => {
                    const serviceDatabaseUrl =
                        provisioner.serviceDatabaseUrl
                    if (serviceDatabaseUrl === undefined) {
                        throw new Error(
                            'The service database provisioner cannot resolve the identity database URL'
                        )
                    }
                    const identityUrl = await runPromiseUnwrapped(
                        serviceDatabaseUrl('identity')
                    )
                    const outcome = await this.seedAdmin(identityUrl, {
                        email: payload.adminEmail,
                        password: payload.adminPassword,
                        name: payload.adminName,
                    })
                    if (outcome.outcome === 'failed') {
                        throw new Error(
                            `Could not create the first administrator: ${outcome.error}`
                        )
                    }
                    this.logger.log(
                        outcome.outcome === 'created'
                            ? `Admin created in identity_db (id=${outcome.userId})`
                            : `Admin already exists in identity_db (id=${outcome.userId})`
                    )
                },
            }
        )
        this.logger.log(
            'Install finished — split databases, global ops baseline and identity admin are ready'
        )
        return result
    }

    /**
     * Attach the API's own stream once it answers, so provisioning is visible.
     *
     * Delegated to `WizardStreamService`, which owns the retry loop and the frame
     * decoding: the stream terminates at THAT service for the browser, and
     * attaching here would be a second reader of the same upstream.
     *
     * A failure here is NOT fatal to the handover: the operator still gets the
     * trigger and the ingress swap, and the readiness poll below is the real
     * gate. Losing the API's log output degrades the progress view, it does not
     * block onboarding.
     */
    private async attachStreamWhenReachable(): Promise<void> {
        try {
            await this.stream.attachWhenReachable(
                this.orchestration,
                undefined,
                this.timeoutMs()
            )
        } catch (error: unknown) {
            const reason =
                error instanceof Error ? error.message : String(error)
            this.logger.warn(`Could not attach the API stream: ${reason}`)
            this.orchestration.log(
                'await_api_boot',
                `Could not stream the API's output (${reason}) — continuing`
            )
        }
    }

    /**
     * Hand the tier over to the boot authority — IN PROCESS.
     *
     * ── WHY THIS IS NOT AN HTTP CALL ANY MORE ────────────────────────────────
     * The setup UI and the orchestrator used to be separate processes, so this was
     * `POST /orchestrator/handover`. They are one process now; a loopback HTTP
     * call would only add a dependency on the service's own DNS name and a
     * network hop that can fail. The two effects the endpoint performed are
     * invoked directly, in the same order:
     *
     *   1. persist `setup_done` (`SetupCompletionService.markDone`),
     *   2. take the boot decision (`OrchestratorService.handover`).
     *
     * ── RETRY / TYPED-ERROR BEHAVIOUR ────────────────────────────────────────
     * A dependency failure (`dependency_missing`) means the durable row is not
     * readable/writable YET — the same condition the old 5xx branch retried — so
     * it is retried until the handover budget expires. Any other failure is a
     * contract error and is surfaced immediately, exactly as the old 4xx branch
     * did.
     */
    private async notifyOrchestrator(): Promise<{
        ok: boolean
        reason: string
    }> {
        const deadline = Date.now() + this.timeoutMs()
        let lastReason: string

        for (;;) {
            try {
                await runPromiseUnwrapped(this.completion.markDone())
                await runPromiseUnwrapped(
                    this.orchestrator.handover('setup_done')
                )
                this.logger.log(
                    'Boot authority updated — the node is marked configured'
                )
                return { ok: true, reason: 'boot authority updated' }
            } catch (error: unknown) {
                lastReason =
                    error instanceof Error ? error.message : String(error)
                if (
                    !isDomainError(error) ||
                    error.kind !== 'dependency_missing'
                ) {
                    return {
                        ok: false,
                        reason: `the boot authority rejected the handover — ${lastReason}`,
                    }
                }
            }

            if (Date.now() >= deadline) {
                return {
                    ok: false,
                    reason: `could not hand over to the boot authority — ${lastReason}`,
                }
            }

            await new Promise((resolve) =>
                setTimeout(resolve, this.pollIntervalMs())
            )
        }
    }

    /**
     * Deliver the operator's choices to the API, retrying until it answers.
     *
     * ── WHY THIS RETRIES RATHER THAN POSTING ONCE ───────────────────────────────
     * The trigger is sent the moment the gate opens, and the API is only then being
     * started (in prod: scheduled as a swarm task). So the first attempts land on a
     * process that does not exist yet, and a single POST would fail the whole
     * handover for the ordinary reason that a container takes seconds to boot.
     *
     * The retry is bounded by the same timeout the readiness poll uses, so a
     * genuinely broken API still fails the onboarding instead of retrying forever.
     *
     * ── WHY A 4xx IS NOT RETRIED ─────────────────────────────────────────────
     * A non-2xx from a *reachable* API means the request itself was rejected —
     * retrying an identical payload cannot change that, and it would hide a real
     * contract error behind a timeout. Connection failures and 5xx are transient
     * startup conditions and are retried.
     */
    private async deliverTrigger(backendUrl: string): Promise<void> {
        const payload = this.gate.triggerPayload()

        if (payload === null) {
            // A restart: `node_config` already holds the completed row, and migrate/seed
            // are idempotent, so the API provisions the delta on its own boot. There is
            // nothing to deliver — and nothing to invent, since the credentials were
            // never persisted (they are the operator's, not ours).
            this.logger.log(
                'No trigger to deliver (setup already complete on this node)'
            )
            return
        }

        const deadline = Date.now() + this.timeoutMs()
        let lastReason: string

        for (;;) {
            try {
                const response = await this.triggerTransport(
                    `${backendUrl}/setup/trigger`,
                    {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(payload),
                    }
                )

                if (response.ok) {
                    this.logger.log(
                        'Setup trigger delivered — the API is provisioning'
                    )
                    return
                }

                // Reachable but refusing: see the note above.
                if (response.status >= 400 && response.status < 500) {
                    const body = await response.text().catch(() => '')
                    throw new Error(
                        `the API rejected the setup trigger (HTTP ${String(response.status)}): ${body.slice(0, 200)}`
                    )
                }

                lastReason = `the API answered ${String(response.status)}`
            } catch (error: unknown) {
                // A non-2xx that we threw ourselves propagates: it is a contract error,
                // not a startup condition.
                if (
                    error instanceof Error &&
                    error.message.startsWith('the API rejected')
                ) {
                    throw error
                }
                lastReason =
                    error instanceof Error ? error.message : String(error)
            }

            if (Date.now() >= deadline) {
                throw new Error(
                    `could not deliver the setup trigger — ${lastReason}`
                )
            }

            await new Promise((resolve) =>
                setTimeout(resolve, this.pollIntervalMs())
            )
        }
    }

    /**
     * Poll cadence.
     *
     * 2s: a provisioning run takes tens of seconds, so a slower interval would add
     * noticeable dead time at the end of onboarding, while a faster one would spam
     * a busy API for no gain.
     *
     * A `protected` METHOD rather than a constant so a spec can compress the wait
     * when it is exercising the retry logic — the interval is policy, and policy
     * that cannot be observed without waiting real seconds tends not to be tested.
     */
    pollIntervalMs(): number {
        return 2_000
    }

    /**
     * How long to wait for the API before declaring the handover failed.
     *
     * Five minutes: migrations plus admin bootstrap on a cold database legitimately
     * takes minutes, and a shorter limit would fail a working install. Longer would
     * leave an operator staring at a stuck wizard when something is genuinely
     * wrong — and the wizard offers a retry, so failing fast is recoverable.
     *
     * Also bounds the TRIGGER retry loop, so a misconfigured API cannot spin
     * forever inside `deliverTrigger`.
     */
    timeoutMs(): number {
        return 300_000
    }

    /**
     * Withdraw the wizard: point `setup.<host>` at the API's done page.
     *
     * Called on a CONFIGURED node, where the handover pipeline does not run. The
     * setup container has deliberately stopped (the gate answers
     * `already-configured`), so without this the route keeps pointing at it and
     * the operator's bookmark is a 502. Rewritten, never deleted, so the hostname
     * stays answerable.
     */
    async withdraw(): Promise<void> {
        await this.ingress.pointSetupAtDonePage(this.apiBackendUrl())
    }
}

/** The tag: what a module provides and a consumer asks for (`HandoverOrchestratorService["Service"]` is its type). */
export class HandoverOrchestratorService extends Context.Service<
    HandoverOrchestratorService,
    HandoverOrchestratorServiceImpl
>()('orchestrator/HandoverOrchestratorService') {
    static readonly live = HandoverOrchestratorServiceImpl
}
