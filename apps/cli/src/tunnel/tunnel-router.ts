import { implement, type Router } from '@orpc/server'
import { Effect, Redacted } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import {
    setupTunnelContract,
    type SetupSnapshot,
    type SealedEnvelope,
} from '@deployer/setup-contracts'

import { forEachStream } from '../client/streams'
import { CliError } from '../runtime/output-errors/errors'

import {
    claimProofInput,
    codeProofInput,
    constantTimeEqual,
    deriveSessionKey,
    hmacSha256Base64Url,
    isEnvelopeExpired,
    normalizePairingCode,
    openEnvelope,
} from './envelope-codec'
import { TunnelEventQueue } from './tunnel-event-queue'

import type { SetupSessionClientShape } from '../local/clients/setup-session-client'

/** The relay invokes calls on this router, but it is not a domain collaborator. */
export type TunnelSession = TunnelSessionState

export type TunnelCallContext = {
    readonly sessionId: string
}

export type TunnelDescriptor = {
    readonly sessionId: string
    readonly uiVersion: string
    readonly protocolVersion: number
    readonly deploymentVersion: string
    readonly cliPublicKey: string
    readonly cliNonce: string
    readonly keyMac: string
    readonly expiresAt: number
}

export type TunnelSessionOptions = {
    readonly sessionId: string
    readonly claimToken: Redacted.Redacted
    readonly pairingCode: string
    readonly cliPublicKey: string
    readonly cliPrivateKey: CryptoKey
    readonly cliNonce: string
    readonly keyMac: string
    readonly claimCommitment: string
    readonly fingerprint: string
    readonly uiVersion: string
    readonly protocolVersion: number
    readonly deploymentVersion: string
    readonly mode: 'first-run' | 'configure'
    readonly expiresAt: number
    /** Relay URL with the CLI fragment already appended. */
    readonly browserUrl: string
    /** The relay-issued URL without the fragment. */
    readonly relayBrowserUrl: string
    readonly tunnelUrl: string
    readonly tunnelCredential: Redacted.Redacted
    readonly eventCapacity?: number
}

type PairingState = {
    readonly key: CryptoKey
    readonly browserPublicKey: string
    readonly browserNonce: string
    readonly pairedAt: number
}

export type InnerResponse = {
    readonly type: 'response'
    readonly requestId: string
    readonly ok: boolean
    readonly output?: unknown
    readonly error?: {
        readonly code: string
        readonly message: string
    }
}

/**
 * One hosted setup session in the CLI process.
 *
 * It is intentionally mutable only around pairing and the replay cursor; the
 * claim, keys and descriptor are fixed at creation. The service that creates
 * it and the socket service that serves it share this instance.
 */
export class TunnelSessionState {
    readonly sessionId: string
    readonly claimToken: Redacted.Redacted
    readonly pairingCode: string
    readonly cliPublicKey: string
    readonly cliPrivateKey: CryptoKey
    readonly cliNonce: string
    readonly keyMac: string
    readonly claimCommitment: string
    readonly fingerprint: string
    readonly uiVersion: string
    readonly protocolVersion: number
    readonly deploymentVersion: string
    readonly mode: 'first-run' | 'configure'
    readonly expiresAt: number
    readonly browserUrl: string
    readonly relayBrowserUrl: string
    readonly tunnelUrl: string
    readonly tunnelCredential: Redacted.Redacted
    readonly events: TunnelEventQueue

    private pairing: PairingState | null = null
    private claimUsed = false
    private lastCommandSequence = 0
    private readonly responses = new Map<string, InnerResponse>()
    private readonly inFlight = new Set<string>()
    private snapshotRequested = false
    private snapshotLoading = false
    private forwardingStarted = false
    private lastInnerSequence = 0

    constructor(options: TunnelSessionOptions) {
        this.sessionId = options.sessionId
        this.claimToken = options.claimToken
        this.pairingCode = options.pairingCode
        this.cliPublicKey = options.cliPublicKey
        this.cliPrivateKey = options.cliPrivateKey
        this.cliNonce = options.cliNonce
        this.keyMac = options.keyMac
        this.claimCommitment = options.claimCommitment
        this.fingerprint = options.fingerprint
        this.uiVersion = options.uiVersion
        this.protocolVersion = options.protocolVersion
        this.deploymentVersion = options.deploymentVersion
        this.mode = options.mode
        this.expiresAt = options.expiresAt
        this.browserUrl = options.browserUrl
        this.relayBrowserUrl = options.relayBrowserUrl
        this.tunnelUrl = options.tunnelUrl
        this.tunnelCredential = options.tunnelCredential
        this.events = new TunnelEventQueue({
            sessionId: options.sessionId,
            capacity: options.eventCapacity,
            expiresAt: () => this.expiresAt,
        })
    }

    get paired(): boolean {
        return this.pairing !== null
    }

    get e2eKey(): CryptoKey | null {
        return this.pairing?.key ?? null
    }

    get browserPublicKey(): string | null {
        return this.pairing?.browserPublicKey ?? null
    }

    describe(): TunnelDescriptor {
        return {
            sessionId: this.sessionId,
            uiVersion: this.uiVersion,
            protocolVersion: this.protocolVersion,
            deploymentVersion: this.deploymentVersion,
            cliPublicKey: this.cliPublicKey,
            cliNonce: this.cliNonce,
            keyMac: this.keyMac,
            expiresAt: this.expiresAt,
        }
    }

    /**
     * Store the browser's public material, derive the session key and seed the
     * first sealed event. A second call is refused: the claim is single-use.
     */
    acceptPairing(input: {
        readonly key: CryptoKey
        readonly browserPublicKey: string
        readonly browserNonce: string
    }): boolean {
        if (this.pairing !== null) return false
        this.pairing = {
            key: input.key,
            browserPublicKey: input.browserPublicKey,
            browserNonce: input.browserNonce,
            pairedAt: Date.now(),
        }
        this.claimUsed = true
        this.events.activate(input.key)
        this.events.push('session.paired', {
            type: 'paired',
            sessionId: this.sessionId,
        })
        return true
    }

    get claimConsumed(): boolean {
        return this.claimUsed
    }

    /**
     * Commands use their own monotonic producer sequence. The browser seeds it
     * from wall-clock time and explicitly allows gaps after a reload; only a
     * replay (or an older sequence) is refused. A gap never gets a second
     * dispatch, and every accepted sequence gets exactly one response event.
     */
    tryCommandSequence(sequence: number): boolean {
        if (sequence <= this.lastCommandSequence) return false
        this.lastCommandSequence = sequence
        return true
    }

    responseFor(requestId: string): InnerResponse | undefined {
        return this.responses.get(requestId)
    }

    /** Claim one request before dispatching it off the command handler. */
    beginRequest(requestId: string): boolean {
        if (this.responses.has(requestId) || this.inFlight.has(requestId)) {
            return false
        }
        this.inFlight.add(requestId)
        return true
    }

    finishRequest(response: InnerResponse): void {
        this.inFlight.delete(response.requestId)
        this.rememberResponse(response)
    }

    rememberResponse(response: InnerResponse): void {
        this.responses.set(response.requestId, response)
        if (this.responses.size > 256) {
            const oldest = this.responses.keys().next().value
            if (oldest !== undefined) this.responses.delete(oldest)
        }
    }

    /**
     * The first event on a subscription is the snapshot. It is best-effort:
     * an orchestrator that is not ready must not kill the sealed stream.
     */
    async ensureSnapshot(
        host: EffectHostShape,
        setup: SetupSessionClientShape
    ): Promise<void> {
        if (!this.paired || this.snapshotRequested || this.snapshotLoading) {
            return
        }
        this.snapshotRequested = true
        this.snapshotLoading = true
        try {
            const snapshot: SetupSnapshot = await host.runUnwrapped(
                setup.snapshot()
            )
            this.events.push('session.snapshot', {
                type: 'event',
                event: {
                    type: 'snapshot',
                    sequence: 0,
                    snapshot,
                },
            })
        } catch {
            // Snapshot-first is a best-effort reconciliation path. The live
            // stream and later command results still carry the truth.
            this.snapshotRequested = false
        } finally {
            this.snapshotLoading = false
        }
    }

    /**
     * Forward the orchestrator's setup event stream into the sealed queue.
     * The forwarding fiber belongs to the application host, not to one socket,
     * so a tunnel reconnect does not restart the setup engine stream.
     */
    startEventForwarding(
        host: EffectHostShape,
        setup: SetupSessionClientShape
    ): void {
        if (!this.paired || this.forwardingStarted) return
        this.forwardingStarted = true
        const events = this.events
        const setLastSequence = (sequence: number): void => {
            if (sequence > 0) this.lastInnerSequence = sequence
        }
        let afterSequence = this.lastInnerSequence
        const program = Effect.gen(function* () {
            const source = yield* setup.events(
                afterSequence > 0 ? { afterSequence } : {}
            )
            yield* forEachStream(source, (event) => {
                if (event.type === 'snapshot') {
                    events.push('session.snapshot', {
                        type: 'event',
                        event,
                    })
                } else {
                    events.push('session.event', {
                        type: 'event',
                        event,
                    })
                }
                setLastSequence(event.sequence)
                afterSequence = event.sequence
                return true
            })
        }).pipe(Effect.catch(() => Effect.void))
        host.fork(`cli/tunnel/events/${this.sessionId}`, program)
    }
}

/**
 * The CLI's `setupTunnelContract` implementation.
 *
 * The relay is the caller; every input is either descriptor metadata or an
 * opaque sealed envelope. The inner `setupSessionContract` never appears on
 * this surface.
 */
export function buildTunnelRouter(options: {
    readonly session: TunnelSessionState
    readonly setup: SetupSessionClientShape
    readonly host: EffectHostShape
}): Router<TunnelCallContext> {
    const { session, setup, host } = options

    // The implemented router is structurally the Router the websocket handler
    // serves; strict consumers need the widening, the CLI's config does not.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    return implement(setupTunnelContract).router({
        tunnel: {
            info: implement(setupTunnelContract.tunnel.info).handler(() =>
                session.describe()
            ),
        },
        pairing: {
            hello: implement(setupTunnelContract.pairing.hello).handler(
                async ({ input }) =>
                    pairingHello({ session, setup, host, input })
            ),
            code: implement(setupTunnelContract.pairing.code).handler(
                async ({ input }) =>
                    pairingCode({ session, setup, host, input })
            ),
        },
        session: {
            command: implement(setupTunnelContract.session.command).handler(
                async ({ input }) =>
                    command({
                        session,
                        setup,
                        host,
                        input,
                    })
            ),
            events: implement(setupTunnelContract.session.events).handler(
                ({ input, signal }) => {
                    if (session.paired) {
                        void session.ensureSnapshot(host, setup)
                    }
                    // The contract uses the observable-first builder; oRPC's
                    // event-iterator runtime accepts the async iterable too.
                    return session.events.subscribe(input.afterSequence, signal)
                }
            ),
        },
    }) as unknown as Router<TunnelCallContext>
}

/** The name report 08 uses for the same pure builder. */
export const buildSetupTunnelRouter = buildTunnelRouter

async function pairingHello(input: {
    readonly session: TunnelSessionState
    readonly setup: SetupSessionClientShape
    readonly host: EffectHostShape
    readonly input: {
        readonly sessionId: string
        readonly browserPublicKey: string
        readonly browserNonce: string
        readonly claimProof: string
    }
}): Promise<{ readonly accepted: boolean }> {
    const { session } = input
    if (
        input.input.sessionId !== session.sessionId ||
        session.claimConsumed ||
        Date.now() >= session.expiresAt
    ) {
        return { accepted: false }
    }

    const expected = await hmacSha256Base64Url(
        Redacted.value(session.claimToken),
        claimProofInput({
            sessionId: session.sessionId,
            browserPublicKey: input.input.browserPublicKey,
            browserNonce: input.input.browserNonce,
        })
    )
    if (!constantTimeEqual(expected, input.input.claimProof)) {
        return { accepted: false }
    }

    return completePairing({
        session,
        setup: input.setup,
        host: input.host,
        browserPublicKey: input.input.browserPublicKey,
        browserNonce: input.input.browserNonce,
    })
}

/**
 * The pairing-code fallback completes the same handshake as `hello`.
 *
 * The browser proves possession of the short code and binds the proof to its
 * ephemeral key and nonce. The CLI verifies the code, then accepts either a
 * proof keyed by that code (what a browser that never saw the fragment can
 * compute) or by the CLI-held claim (what a client that also has the fragment
 * computes). Neither path echoes the claim or the code.
 */
async function pairingCode(input: {
    readonly session: TunnelSessionState
    readonly setup: SetupSessionClientShape
    readonly host: EffectHostShape
    readonly input: {
        readonly sessionId: string
        readonly code: string
        readonly browserPublicKey: string
        readonly browserNonce: string
        readonly proof: string
    }
}): Promise<{ readonly accepted: boolean }> {
    const { session } = input
    if (
        input.input.sessionId !== session.sessionId ||
        session.pairingCode.length === 0 ||
        session.paired ||
        session.claimConsumed ||
        Date.now() >= session.expiresAt
    ) {
        return { accepted: false }
    }

    const code = normalizePairingCode(input.input.code)
    if (!constantTimeEqual(normalizePairingCode(session.pairingCode), code)) {
        return { accepted: false }
    }

    // The UI sends the normalized code; accept a proof over the exact typed
    // form too, so dashes/lower case in a hand-built client do not change the
    // fallback's meaning.
    const typedCode = input.input.code.trim()
    const proofInputs = new Set([
        codeProofInput({
            sessionId: session.sessionId,
            code,
            browserPublicKey: input.input.browserPublicKey,
            browserNonce: input.input.browserNonce,
        }),
    ])
    if (typedCode !== code) {
        proofInputs.add(
            codeProofInput({
                sessionId: session.sessionId,
                code: typedCode,
                browserPublicKey: input.input.browserPublicKey,
                browserNonce: input.input.browserNonce,
            })
        )
    }
    const secrets = [code, Redacted.value(session.claimToken)]
    const expected = await Promise.all(
        secrets.flatMap((secret) =>
            [...proofInputs].map((proofInput) =>
                hmacSha256Base64Url(secret, proofInput)
            )
        )
    )
    if (
        !expected.some((value) => constantTimeEqual(value, input.input.proof))
    ) {
        return { accepted: false }
    }

    return completePairing({
        session,
        setup: input.setup,
        host: input.host,
        browserPublicKey: input.input.browserPublicKey,
        browserNonce: input.input.browserNonce,
    })
}

/**
 * Derive the E2E key, store the browser material and seed the sealed stream.
 * Both pairing proofs end here so their post-acceptance behaviour cannot drift.
 */
async function completePairing(input: {
    readonly session: TunnelSessionState
    readonly setup: SetupSessionClientShape
    readonly host: EffectHostShape
    readonly browserPublicKey: string
    readonly browserNonce: string
}): Promise<{ readonly accepted: boolean }> {
    const { session } = input
    try {
        const key = await deriveKey(session, input.browserPublicKey)
        if (
            !session.acceptPairing({
                key,
                browserPublicKey: input.browserPublicKey,
                browserNonce: input.browserNonce,
            })
        ) {
            return { accepted: false }
        }
        // The paired envelope must be first; the snapshot follows it.
        void session.ensureSnapshot(input.host, input.setup)
        session.startEventForwarding(input.host, input.setup)
        return { accepted: true }
    } catch {
        return { accepted: false }
    }
}

async function command(input: {
    readonly session: TunnelSessionState
    readonly setup: SetupSessionClientShape
    readonly host: EffectHostShape
    readonly input: SealedEnvelope
}): Promise<{ readonly accepted: boolean }> {
    const { session } = input
    if (!session.paired) return { accepted: false }
    if (
        input.input.sessionId !== session.sessionId ||
        isEnvelopeExpired(input.input)
    ) {
        return { accepted: false }
    }

    const key = session.e2eKey
    if (key === null) return { accepted: false }

    let payload
    try {
        payload = await openEnvelope(key, input.input)
    } catch {
        return { accepted: false }
    }
    if (payload.type !== 'request') {
        return { accepted: false }
    }
    if (!session.tryCommandSequence(input.input.sequence)) {
        return { accepted: false }
    }

    if (!session.beginRequest(payload.requestId)) {
        return { accepted: true }
    }

    // The relay's `session.command` is an ack, not the response. Dispatch the
    // possibly long orchestrator call off this handler; its sealed response is
    // published on the same event stream the browser opened before hello.
    void dispatch({
        setup: input.setup,
        host: input.host,
        request: payload,
    })
        .then((response) => {
            session.finishRequest(response)
            session.events.push('session.event', response)
        })
        .catch((cause: unknown) => {
            const response: InnerResponse = {
                type: 'response',
                requestId: payload.requestId,
                ok: false,
                error: innerError(cause),
            }
            session.finishRequest(response)
            session.events.push('session.event', response)
        })
    return { accepted: true }
}

async function dispatch(input: {
    readonly setup: SetupSessionClientShape
    readonly host: EffectHostShape
    readonly request: {
        readonly requestId: string
        readonly procedure: string
        readonly input: unknown
    }
}): Promise<InnerResponse> {
    const method = resolveInnerProcedure(input.setup, input.request.procedure)
    if (method === null) {
        return {
            type: 'response',
            requestId: input.request.requestId,
            ok: false,
            error: {
                code: 'UNSUPPORTED_INNER_PROCEDURE',
                message: `The CLI tunnel does not expose ${input.request.procedure}.`,
            },
        }
    }

    try {
        const output = await input.host.runUnwrapped(
            method.invoke.call(method.receiver, input.request.input)
        )
        return {
            type: 'response',
            requestId: input.request.requestId,
            ok: true,
            output,
        }
    } catch (cause) {
        return {
            type: 'response',
            requestId: input.request.requestId,
            ok: false,
            error: innerError(cause),
        }
    }
}

/**
 * The hosted UI names procedures without the `session.` transport prefix. The
 * relay contract's older spellings include it, so normalize both before
 * resolving the method on the orchestrator client. `ping` is the legacy alias
 * for the snapshot call.
 */
const INNER_PROCEDURES = new Set([
    'snapshot',
    'draft',
    'update',
    'validate',
    'apply',
    'cancel',
    'retry',
    'preflight',
    'probeDatabase',
    'destination',
    'health',
    'mesh.status',
    'mesh.join',
    'mesh.token',
])

function canonicalProcedure(procedure: string): string {
    const stripped = procedure.startsWith('session.')
        ? procedure.slice('session.'.length)
        : procedure
    return stripped === 'ping' ? 'snapshot' : stripped
}

type ResolvedInnerProcedure = {
    readonly invoke: (
        this: unknown,
        input: unknown
    ) => Effect.Effect<unknown, unknown>
    readonly receiver: unknown
}

function resolveInnerProcedure(
    setup: SetupSessionClientShape,
    procedure: string
): ResolvedInnerProcedure | null {
    const name = canonicalProcedure(procedure)
    if (!INNER_PROCEDURES.has(name)) return null

    const parts = name.split('.')
    let receiver: unknown = setup
    for (const [index, part] of parts.entries()) {
        if (receiver === null || typeof receiver !== 'object') return null
        const next = (receiver as Record<string, unknown>)[part]
        if (next === undefined) return null
        if (index === parts.length - 1) {
            if (typeof next !== 'function') return null
            return {
                invoke: next as ResolvedInnerProcedure['invoke'],
                receiver,
            }
        }
        receiver = next
    }
    return null
}

function innerError(cause: unknown): {
    readonly code: string
    readonly message: string
} {
    if (cause instanceof CliError) {
        return { code: cause.code, message: cause.reason }
    }
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'code' in cause &&
        typeof (cause as { readonly code?: unknown }).code === 'string'
    ) {
        const error = cause as {
            readonly code: string
            readonly message?: unknown
            readonly reason?: unknown
        }
        return {
            code: error.code,
            message:
                typeof error.reason === 'string'
                    ? error.reason
                    : typeof error.message === 'string'
                      ? error.message
                      : 'The inner setup procedure failed.',
        }
    }
    if (cause instanceof Error) {
        return { code: 'INNER_PROCEDURE_FAILED', message: cause.message }
    }
    return {
        code: 'INNER_PROCEDURE_FAILED',
        message: 'The inner setup procedure failed.',
    }
}

async function deriveKey(
    session: TunnelSessionState,
    browserPublicKey: string
): Promise<CryptoKey> {
    return deriveSessionKey({
        privateKey: session.cliPrivateKey,
        peerPublicKey: browserPublicKey,
        sessionId: session.sessionId,
    })
}
