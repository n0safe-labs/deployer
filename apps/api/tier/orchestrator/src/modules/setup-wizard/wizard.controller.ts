import { Controller, Inject, Logger } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { ORPCError } from '@orpc/server'

import { setupAppContract } from '@deployer/bff-contracts'
import type {
    SetupPostSetupDestination,
    SetupPostSetupVerification,
    SetupProbeDbResult,
} from '@deployer/contracts-entities'
import { accessPublic, procedure } from '@deployer/nest-effect'
import { EnvService } from '@deployer/shared/config/env/env.module'
import {
    resolveSetupClaimToken,
    setupClaimFromRequest,
    verifySetupClaim,
} from '@deployer/shared/core/modules/setup/setup-claim'

import { SetupPreflightService } from '@/modules/setup-cluster/services/setup-preflight.service'
import { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import {
    isRunInFlight,
    SETUP_ALREADY_RUNNING,
} from '@/modules/setup-health/setup-run/setup-run'
import { installRunsInOrchestrator } from '@/modules/setup-install/install-job/install-job.config'
import { localInstallPayloadOf } from '@/modules/setup-install/install-job/install-job.payload'
import { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import { MeshOnboardingService } from './mesh-onboarding/mesh-onboarding.service'
import { SetupGateService } from './setup-gate/setup-gate.service'
import { WizardStateService } from './wizard-state/wizard-state.service'
import { WizardStreamService } from './wizard-stream.service'
import { WizardUpstreamService } from './wizard-upstream.service'

/**
 * The forwarded bodies, named by the entity schemas rather than re-declared.
 *
 * The API answers these procedures with exactly these shapes, so typing the
 * forward by the contract's own entity types keeps the two ends from drifting:
 * a field the API adds is visible here, and one it removes is a compile error.
 */
type ProbeDbBody = SetupProbeDbResult

/**
 * Why a trigger payload cannot produce a working install, or `null` when it can.
 *
 * The oRPC input schema already requires these fields (`setupInitializeInputSchema`),
 * so this is the SECOND line of defence, and the one that survives a caller that
 * bypasses the schema: `gate.open()` is what writes `node_config` and (in `prod`)
 * starts the swarm, and it is also reachable from the restart path. A trigger that
 * arrives without an admin email/password would provision a platform nobody can
 * sign in to; without `serverUrl` a remote join advertises no address at all.
 *
 * Refusing BEFORE `open()` is what keeps those from becoming a half-built node:
 * the gate has no undo.
 */
export function setupTriggerRefusal(input: unknown): string | null {
    if (typeof input !== 'object' || input === null) {
        return 'The setup trigger carries no details — send the strategy and its options'
    }
    const payload = input as Record<string, unknown>

    if (
        typeof payload.serverUrl !== 'string' ||
        payload.serverUrl.trim().length === 0
    ) {
        return 'The setup trigger is missing serverUrl — this node would have no address to advertise or return to'
    }

    if (payload.strategy === 'local') {
        if (
            typeof payload.email !== 'string' ||
            payload.email.trim().length === 0
        ) {
            return 'The setup trigger is missing the admin email — nothing would be created to sign in with'
        }
        if (
            typeof payload.password !== 'string' ||
            payload.password.length < 8
        ) {
            return 'The setup trigger is missing a usable admin password (at least 8 characters) — the admin could not sign in'
        }
        return null
    }

    if (payload.strategy === 'remote') {
        if (
            typeof payload.token !== 'string' ||
            payload.token.trim().length === 0
        ) {
            return 'The setup trigger is missing the fleet join token — this node cannot join a cluster'
        }
        return null
    }

    return `The setup trigger names an unknown strategy (${String(payload.strategy)})`
}

/**
 * The setup app's wizard surface, as an oRPC contract router.
 *
 * ── WHY oRPC AND NOT A WILDCARD PROXY ───────────────────────────────────────
 * The previous version forwarded `setup/*path` by string matching. Three
 * problems, all of which this removes:
 *
 *   1. UNTYPED — a path the contract gained would silently 404. Every procedure
 *      here is a named method, so a missing implementation is a compile error.
 *   2. THE GATE WAS HIDDEN — opening it was a side effect inside a string
 *      comparison. It is now the body of `triggerInitialize`, where it is
 *      visible and testable.
 *   3. IT BROKE ON EXPRESS 5 — a wildcard param is an ARRAY there, so
 *      `API_PATHS.includes(["trigger"])` was always false and EVERY proxied call
 *      returned "Unknown setup path". That is the bug this replaces.
 *
 * ── WHY THE CONTRACT IS THE APP'S OWN (`setupAppContract`) ──────────────────
 * It describes what THIS process serves, which is not the same set as the API's
 * `/setup`: `getState` is answered from the shared `node_config` row (the API
 * does not exist yet), and the stream reports work the API cannot report on
 * because it is the thing being started. See the contract's own note.
 *
 * ── WHY THE STREAM IS SUBSCRIBED, NOT PIPED AS BYTES ────────────────────────
 * The stream carries BOTH producers' events: setup's orchestration steps
 * (`initialize_swarm`, `start_api`, `await_api_boot`) and then the API's
 * provisioning events, forwarded verbatim. A byte-pipe could only carry the
 * second, and the wizard needs one continuous timeline.
 */
@Controller()
export class WizardController {
    private readonly logger = new Logger(WizardController.name)

    constructor(
        @Inject(WizardUpstreamService)
        private readonly upstream: WizardUpstreamService['Service'],
        @Inject(WizardStreamService)
        private readonly stream: WizardStreamService['Service'],
        @Inject(SetupGateService)
        private readonly gate: SetupGateService['Service'],
        @Inject(WizardStateService)
        private readonly state: WizardStateService['Service'],
        @Inject(OrchestrationStreamService)
        private readonly orchestration: OrchestrationStreamService['Service'],
        @Inject(SetupPhase)
        private readonly phase: SetupPhase['Service'],
        @Inject(MeshOnboardingService)
        private readonly mesh: MeshOnboardingService['Service'],
        @Inject(SetupPreflightService)
        private readonly preflight: SetupPreflightService['Service'],
        @Inject(EnvService)
        private readonly env: EnvService
    ) {}

    // ─── State (answered LOCALLY — the API does not exist yet) ──────────────

    @Implement(setupAppContract.getState)
    getState() {
        return procedure(setupAppContract.getState)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(() => this.state.getState())
    }

    @Implement(setupAppContract.getNodeStatus)
    getNodeStatus() {
        return procedure(setupAppContract.getNodeStatus)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(() => this.state.getNodeStatus())
    }

    /**
     * Welcome-screen preflight — typed pass/fail/fix rows, answered locally.
     *
     * Read-only, so it still answers on a configured node: there the
     * `already-installed` row IS the explanation for why setup is closed, which a
     * bare 409 could not give the operator.
     */
    @Implement(setupAppContract.getPreflight)
    getPreflight() {
        return procedure(setupAppContract.getPreflight)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(async ({ context }) => {
                // Claim only: a bookmarked setup host must still be able to SHOW
                // the `already-installed` row (and its fix), which a 409 would
                // replace with a bare error.
                this.assertClaim(Reflect.get(context, 'request'))
                return await this.preflight.run()
            })
    }

    // ─── Mesh onboarding (answered LOCALLY, through the node door) ──────────

    /** This node's mesh state. The agent's socket is local, so the API is not involved. */
    @Implement(setupAppContract.getMeshStatus)
    getMeshStatus() {
        return procedure(setupAppContract.getMeshStatus)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(() => this.mesh.getStatus())
    }

    /** Redeem an invite token. A refusal is an answer, not an error. */
    @Implement(setupAppContract.joinMesh)
    joinMesh() {
        return procedure(setupAppContract.joinMesh)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(async ({ input }) => ({
                status: 201 as const,
                headers: {},
                body: await this.mesh.join(input),
            }))
    }

    /** Issue a one-time invite for another node. */
    @Implement(setupAppContract.issueMeshToken)
    issueMeshToken() {
        return procedure(setupAppContract.issueMeshToken)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(async ({ input }) => ({
                status: 201 as const,
                headers: {},
                body: await this.mesh.issueToken(input),
            }))
    }

    /**
     * Decode a signed join code locally for the preview card.
     *
     * Read-only and local: no node-door call, no mutation. The response is an
     * answer (`valid` + `reasonCode`) even when the code is bad.
     */
    @Implement(setupAppContract.previewJoinCode)
    previewJoinCode() {
        return procedure(setupAppContract.previewJoinCode)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(({ input }) =>
                Promise.resolve({
                    status: 201 as const,
                    headers: {},
                    body: this.mesh.previewJoinCode(input.code),
                })
            )
    }

    // ─── Probes (forwarded — they need the API) ─────────────────────────────

    @Implement(setupAppContract.probeDatabase)
    probeDatabase() {
        return procedure(setupAppContract.probeDatabase)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(async ({ input }) => ({
                status: 201 as const,
                headers: {},
                body: await this.forwardJson<ProbeDbBody>(
                    '/setup/probe/database',
                    'POST',
                    input
                ),
            }))
    }

    // ─── Trigger (OPENS THE GATE, then forwards) ────────────────────────────

    /**
     * `POST /setup/trigger` — the operator saying "these are my choices, go".
     *
     * The gate opens HERE, before forwarding, because the forward is what needs
     * the API to exist. Opening it afterwards would deadlock: the API would have
     * to be up to receive the trigger that starts it.
     *
     * ── WHY THE FORWARD IS BEST-EFFORT, AND WHY THAT IS NOT A SILENT FAILURE ──
     * This forward can only succeed if the API is ALREADY running, which is the
     * exception rather than the rule: in `prod` the API is a
     * swarm service that this very trigger causes setup to schedule. So the normal
     * path is `getaddrinfo ENOTFOUND deployer-api`:
     *
     *   Upstream http://deployer-api:3005/setup/trigger unreachable:
     *   getaddrinfo ENOTFOUND deployer-api
     *
     * That is not a fault, and it was being REPORTED as one — the wizard showed
     * "The platform API is not reachable yet (…/setup/trigger) (retry)" at the end
     * of a run that then completed successfully, because the payload had already
     * been retained by the gate and was delivered seconds later by the handover:
     *
     *   [SetupGateService]      🚀 Setup trigger accepted — converging the swarm
     *   [WizardUpstreamService] Upstream …/setup/trigger unreachable: ENOTFOUND   ← noise
     *   [HandoverOrchestrator]  Setup trigger delivered — the API is provisioning ← real
     *
     * `SetupGateService.open()` persists the payload and `deliverTrigger()` retries
     * it against the API's real address until it is accepted. This forward is a
     * best-effort FAST PATH for the one profile where the API is already up
     * (plain `dev`, compose-managed). Failing it must therefore be reported as
     * "accepted, delivery pending" — never as an error the operator has to act on.
     *
     * The gate has ALREADY opened at this point, so the response is truthful:
     * `accepted: true` means the choices were taken, not that the API has them.
     */
    @Implement(setupAppContract.triggerInitialize)
    triggerInitialize() {
        return procedure(setupAppContract.triggerInitialize)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(async ({ input, context }) => {
                // SEC-012 / SETUP-002 — this surface is anonymous, so it must stop
                // being a mutation surface once the node has a platform. The API
                // refuses the forwarded trigger too, but that is too late for the
                // LOCAL side effects here: `gate.open()` writes `node_config` and
                // (in prod) starts the swarm with whatever `swarm.joinToken` the
                // caller supplied. Refusing before `open()` is what keeps a
                // configured node from being re-pointed at another cluster.
                //
                // The claim is checked FIRST because the payload that reaches
                // `gate.open()` carries the operator's admin password and swarm
                // join token: a caller without the installer's URL has no business
                // writing either into this node.
                this.assertSetupOpen(Reflect.get(context, 'request'))
                // CONCURRENCY — a second operator (or tab) holding the same claim
                // link must not restart a run that is already going. `open()`
                // upserts `node_config` and starts the cluster pipeline, so a
                // second call would overwrite the first run's choices mid-flight.
                // The wizard recognises this refusal and attaches to the running
                // install instead of showing an error.
                if (isRunInFlight(this.phase.current().phase)) {
                    throw new ORPCError('CONFLICT', {
                        message: SETUP_ALREADY_RUNNING,
                    })
                }
                // The payload decides what gets built. A trigger that cannot produce
                // a working install is refused HERE, before the gate writes
                // `node_config` or starts a swarm — there is no undo for either, and
                // "setup completed, nobody can sign in" is the failure that leaves.
                const refusal = setupTriggerRefusal(input)
                if (refusal !== null) {
                    throw new ORPCError('BAD_REQUEST', { message: refusal })
                }
                await this.gate.open(input)
                const delivered = await this.tryForwardTrigger(input)
                return {
                    status: 201 as const,
                    headers: {},
                    body: { accepted: true, delivered },
                }
            })
    }

    /**
     * Forward the trigger if the API happens to be up; report whether it was.
     *
     * Never throws: the handover owns delivery, so a connection failure here is
     * "not yet", not "failed". A 4xx is different — the API is reachable and
     * REFUSING the payload, which retrying cannot fix, so that propagates.
     */
    /** The claim half, shared by the mutating procedures and the preflight read. */
    private assertClaim(request: unknown): void {
        // The installer issues ONE claim token and the setup app forwards it.
        // Accept that value when the operator supplied it; otherwise fall back to
        // the historical HMAC derivation for a bare `docker compose up`.
        const expected = resolveSetupClaimToken(
            this.env.get('SETUP_CLAIM_TOKEN'),
            this.env.get('AUTH_SECRET')
        )
        const verdict = verifySetupClaim(
            setupClaimFromRequest(request),
            expected
        )
        if (verdict === 'refused') {
            throw new ORPCError('FORBIDDEN', {
                message:
                    'Open the setup URL printed by the installer (it carries the claim token), then retry.',
            })
        }
    }

    /**
     * Refuse a setup call that is not from the installer-printed URL, or that
     * arrives after the node is configured.
     *
     * One helper because the two refusals belong together: a bookmarked setup
     * URL on a finished install is the common mistake, and "finish or claim" is
     * the only pair of answers this surface has.
     */
    private assertSetupOpen(request: unknown): void {
        this.assertClaim(request)
        if (this.state.getNodeStatus().isConfigured) {
            throw new ORPCError('CONFLICT', {
                message: 'Setup is already complete on this node',
            })
        }
    }

    private async tryForwardTrigger(input: unknown): Promise<boolean> {
        // ORCHESTRATOR_RUNS_INSTALL: the orchestrator installs a local platform
        // itself (the handover runs the one-shot job), so there is nothing to
        // forward. A remote join still goes the old way.
        if (
            installRunsInOrchestrator() &&
            localInstallPayloadOf(input) !== null
        ) {
            this.logger.log(
                'Setup trigger accepted; the orchestrator runs the install itself — nothing is forwarded to the API'
            )
            return false
        }
        try {
            await this.upstream.forward('/setup/trigger', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(input),
            })
            this.logger.log(
                'Setup trigger delivered directly — the API is provisioning'
            )
            return true
        } catch (error: unknown) {
            const reason =
                error instanceof Error ? error.message : String(error)
            this.logger.log(
                `Setup trigger accepted; direct delivery not possible yet (${reason}) — ` +
                    'the handover will deliver it once the API is reachable'
            )
            return false
        }
    }

    // ─── The orchestration stream ───────────────────────────────────────────

    /**
     * The setup progress stream: setup's own steps, then the API's forwarded.
     *
     * Emitted in order:
     *   1. `step_detail` for each step THIS profile performs
     *   2. `snapshot` marking them pending (so the wizard renders all of them)
     *   3. live `log` + `snapshot` events as setup does the work
     *   4. the API's frames, forwarded verbatim once it is up
     *
     * Steps 1–3 are why this is not a byte-pipe: the API cannot report on being
     * started, so setup reports that part itself using the SAME event schema.
     */
    @Implement(setupAppContract.getInitializeStream)
    getInitializeStream() {
        return procedure(setupAppContract.getInitializeStream)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(() => this.stream.orchestratedStream(this.orchestration))
    }

    // ─── Post-setup hints (forwarded) ───────────────────────────────────────

    @Implement(setupAppContract.listPostSetupHints)
    listPostSetupHints() {
        return procedure(setupAppContract.listPostSetupHints)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(() =>
                this.forwardJson('/setup/post-setup/hints', 'GET', undefined)
            )
    }

    @Implement(setupAppContract.dismissPostSetupHint)
    dismissPostSetupHint() {
        return procedure(setupAppContract.dismissPostSetupHint)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(async ({ input }) => ({
                status: 201 as const,
                headers: {},
                body: await this.forwardJson<{ ok: boolean }>(
                    '/setup/post-setup/hints/dismiss',
                    'POST',
                    input
                ),
            }))
    }

    // ─── Where the operator goes next (forwarded) ───────────────────────────

    /**
     * Relay the API's answer for the final "continue to dashboard" click.
     *
     * FORWARDED rather than computed locally. This app knows its OWN hostname but
     * nothing about whether a dashboard exists — that is a flag the API owns — and
     * guessing from the hostname is exactly what produced a 404 on the last click
     * of an "API only" setup.
     *
     * A failed forward falls back to THIS app's own origin instead of throwing:
     * the operator has just completed setup and must be able to leave, and the
     * wizard's done page is on this origin and therefore always answerable.
     */
    @Implement(setupAppContract.getPostSetupDestination)
    getPostSetupDestination() {
        return procedure(setupAppContract.getPostSetupDestination)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(async () => {
                try {
                    return await this.forwardJson<SetupPostSetupDestination>(
                        '/setup/post-setup/destination',
                        'GET',
                        undefined
                    )
                } catch (error: unknown) {
                    const reason =
                        error instanceof Error ? error.message : String(error)
                    this.logger.warn(
                        `Post-setup destination unavailable (${reason}) — staying on the setup surface`
                    )
                    return {
                        kind: 'api-console' as const,
                        url: this.upstream.baseUrl() + '/setup/done',
                        managedWebEnabled: false,
                    }
                }
            })
    }

    // ─── Proof that the platform really answers (forwarded) ─────────────────

    /**
     * Relay the API's verdict on whether it and the dashboard answer through the
     * cluster ingress.
     *
     * NO FALLBACK, unlike the destination. A destination has a safe default (this
     * app's own origin); a verification does not — inventing "all good" for an API
     * that did not answer would be exactly the false success this exists to catch.
     * The transport failure surfaces as `SERVICE_UNAVAILABLE`, which the wizard
     * treats as "still waiting": the API legitimately goes quiet for a moment
     * while the ingress is swapped.
     */
    @Implement(setupAppContract.getPostSetupVerification)
    getPostSetupVerification() {
        return procedure(setupAppContract.getPostSetupVerification)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(
                async () =>
                    await this.forwardJson<SetupPostSetupVerification>(
                        '/setup/post-setup/verification',
                        'GET',
                        undefined
                    )
            )
    }

    // ─── Recovery ───────────────────────────────────────────────────────────

    /**
     * Run the handover again after it failed.
     *
     * A failed handover tore nothing down, and every step is idempotent, so the
     * recovery is "do it again" rather than "start over and re-enter everything".
     * Re-entering `launching` is what the handover pipeline is subscribed to — the
     * same edge that started it the first time — so there is ONE way to run it.
     *
     * Refused unless the run actually FAILED: a retry clicked mid-handover would
     * otherwise reset a phase that is working.
     */
    @Implement(setupAppContract.retryHandover)
    retryHandover() {
        return procedure(setupAppContract.retryHandover)
            .use(
                accessPublic(
                    'pre-account setup wizard; the setup claim token gates the setup host'
                )
            )
            .handler(async () => {
                const current = this.phase.current()
                if (current.phase !== 'failed') {
                    return {
                        status: 201 as const,
                        headers: {},
                        body: { accepted: false },
                    }
                }

                const failedPhase = current.failedPhase
                this.logger.log(
                    `Operator asked to retry failed setup (failed phase: ${failedPhase ?? 'unknown'})`
                )
                this.orchestration.clearFailure()
                this.phase.reset()

                // ── PHASE-AWARE RETRY ────────────────────────────────────────
                // A failure before the gate belongs to the cluster bootstrap:
                // re-entering `launching` there would start a handover for a
                // swarm that was never founded. Re-open the gate instead, which
                // re-runs the same cluster branch the first apply used.
                if (
                    failedPhase === null ||
                    failedPhase === 'clustering' ||
                    failedPhase === 'collecting' ||
                    failedPhase === 'awaiting'
                ) {
                    await this.gate.open(this.gate.triggerPayload())
                    return {
                        status: 201 as const,
                        headers: {},
                        body: { accepted: true },
                    }
                }

                // Everything after the gate re-enters the handover pipeline. It
                // records `provisioning`/`handover` itself; `launching` is the
                // edge it subscribes to, so retrying is ONE way to run it.
                this.phase.record(
                    'launching',
                    `Retrying setup after the ${failedPhase} phase failed`
                )
                return {
                    status: 201 as const,
                    headers: {},
                    body: { accepted: true },
                }
            })
    }

    // ─── Forwarding helper ──────────────────────────────────────────────────

    /**
     * Forward a call to the API and return its JSON body.
     *
     * A transport failure becomes `SERVICE_UNAVAILABLE`, not a 500, because during
     * onboarding "the API is not up yet" is an EXPECTED state (it starts behind
     * the gate) — and the wizard renders that code as progress rather than as a
     * fault. That distinction only exists because the code is typed in the
     * contract.
     */
    private async forwardJson<T>(
        path: string,
        method: string,
        body: unknown
    ): Promise<T> {
        const init: RequestInit = {
            method,
            headers: { 'content-type': 'application/json' },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }

        let response: Response
        try {
            response = await this.upstream.forward(path, init)
        } catch (error: unknown) {
            const reason =
                error instanceof Error ? error.message : String(error)
            this.logger.warn(`Upstream ${path} unreachable: ${reason}`)
            // `upstream.forward` already reports the FULL address it dialled
            // ("…deployer-api:3005/setup/trigger"). Re-stating the path here instead
            // threw that away and produced a message with an EMPTY host — a symptom
            // that pointed at routing rather than at the address actually used:
            //
            //   Error  The platform API is not reachable yet (/setup/trigger)
            //
            // So the upstream's own message is propagated verbatim and only padded
            // with our resolved address when it carries none.
            throw new ORPCError('SERVICE_UNAVAILABLE', {
                message: reason.includes(' is not reachable yet')
                    ? reason
                    : `The platform API is not reachable yet (${this.upstream.urlFor(path)})`,
                data: { message: reason },
            })
        }

        if (!response.ok) {
            const text = await response.text().catch(() => '')
            this.logger.warn(
                `Upstream ${path} answered ${String(response.status)}: ${text.slice(0, 200)}`
            )
            // A reachable API refusing the request is a real contract error, so it is
            // surfaced rather than retried — resending an identical payload cannot fix
            // a 4xx.
            throw new ORPCError('BAD_GATEWAY', {
                message: `The platform API rejected ${path} (HTTP ${String(response.status)})`,
                data: { message: text.slice(0, 300) },
            })
        }

        return (await response.json()) as T
    }
}
