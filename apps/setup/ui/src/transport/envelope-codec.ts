/**
 * Browser-side E2E codec for hosted setup.
 *
 * The relay is envelope-aware but domain-neutral: it routes
 * `SealedEnvelope` values and never sees the inner setup payload. This module
 * performs the pairing handshake (verify the CLI's `keyMac`, prove the claim,
 * derive the X25519/HKDF key) and then seals/opens the inner request,
 * response, event and paired payloads.
 *
 * Every primitive comes from `@deployer/setup-e2e`; there is no second crypto
 * implementation and no plaintext fallback.
 */
import type {
    SealedEnvelope,
    SetupRelayContract,
} from '@deployer/setup-contracts'
import {
    base64UrlEncode,
    claimProofInput,
    codeProofInput,
    deriveSessionKey,
    envelopeAad,
    fingerprint as publicKeyFingerprint,
    generateX25519KeyPair,
    hmacSha256Base64Url,
    innerPayloadSchema,
    innerRequestSchema,
    keyMacInput,
    normalizePairingCode,
    openJson,
    randomBytes,
    sealJson,
    type InnerPayload,
} from '@deployer/setup-e2e'

import { SetupTransportError } from '@/lib/errors'

import { getHeldPairingFragment, type SetupPairingFragment } from './pairing'

import type { ContractRouterClient } from '@orpc/contract'

/** The relay is envelope-aware but domain-neutral; it never sees this payload. */
export type RelayClient = ContractRouterClient<SetupRelayContract>

/** The outer kind the browser uses for an encrypted inner request. */
const REQUEST_KIND = 'session.command' satisfies SealedEnvelope['kind']

/** The browser re-seals a request if the operator retries; keep it short-lived. */
const REQUEST_TTL_MS = 2 * 60 * 1_000

/** The receiver accepts an envelope for one extra minute of clock skew. */
const ENVELOPE_CLOCK_SKEW_MS = 60 * 1_000

/** The terminal prompt waits for a human; do not hang the tab forever. */
const PAIRING_TIMEOUT_MS = 5 * 60 * 1_000

const BROWSER_NONCE_BYTES = 24
const MAX_SEEN_NONCES = 4_096

export interface BuiltRequest {
    readonly requestId: string
    readonly envelope: SealedEnvelope
}

/** The minimum material needed to reopen the SAME paired session. */
export interface ResumedBrowserSession {
    readonly sessionId: string
    /** Non-extractable AES-GCM key; structured-cloned through IndexedDB. */
    readonly key: CryptoKey
    readonly browserNonce: string
    readonly lastOuterSequence: number
    /** Absolute session expiry from the last successful `session.describe`. */
    readonly expiresAt: number
}

/** What the channel persists after pairing. Never includes the claim. */
export interface BrowserSessionMaterial {
    readonly sessionId: string
    readonly key: CryptoKey
    readonly browserNonce: string
    readonly expiresAt: number
}

/** A browser that has the short code instead of the URL fragment. */
export interface PairingCodeInput {
    readonly sessionId: string
    readonly code: string
}

export interface SealedRequestInput {
    readonly procedure: string
    readonly input: unknown
    /** Supplied by the channel so it can register the waiter first. */
    readonly requestId?: string
}

export interface PairOptions {
    readonly signal?: AbortSignal
    /**
     * Runs after the key/nonce are prepared but before `session.hello`.
     * The hosted channel uses it to open the sealed event iterator first, so
     * the CLI's `session.paired` envelope cannot be missed.
     */
    readonly beforeHello?: () => Promise<void>
}

export interface WaitForPairedOptions {
    readonly signal?: AbortSignal
    readonly timeoutMs?: number
}

/**
 * The browser's half of the E2E channel.
 *
 * `prepare`/`hello` are split so the caller can subscribe to the relay event
 * iterator between them. The paired envelope is authoritative: `hello`
 * returning `{ accepted: true }` only says the relay forwarded it.
 */
export interface BrowserEnvelopeCodec {
    readonly sessionId: string
    /** True when the codec was rebuilt from persisted material (no hello). */
    readonly resumed: boolean
    /** Highest authenticated outer envelope sequence seen so far. */
    readonly lastOuterSequence: number
    /** Material to persist after pairing; null before pairing or after close. */
    readonly resumeMaterial: BrowserSessionMaterial | null
    /** The fingerprint the CLI terminal displays, e.g. `ab:cd:12:34`. */
    readonly fingerprint: string | null

    prepare(signal?: AbortSignal): Promise<void>
    hello(signal?: AbortSignal): Promise<void>
    /** Submit the pairing code for a code-only codec. */
    submitCode(signal?: AbortSignal): Promise<void>
    waitForPaired(options?: WaitForPairedOptions): Promise<void>
    pair(options?: PairOptions): Promise<void>

    sealRequest(input: SealedRequestInput): Promise<BuiltRequest>
    openEnvelope(envelope: SealedEnvelope): Promise<InnerPayload>
    close(): void
}

export interface BrowserEnvelopeCodecOptions {
    readonly relay: RelayClient
    /** Defaults to the fragment held by `pairing.ts` (read once, then stripped). */
    readonly fragment?: SetupPairingFragment
    /**
     * Pair with the CLI-generated short code instead of a fragment claim.
     * Mutually exclusive with `fragment` and `resume`; no claim is involved.
     */
    readonly codePairing?: PairingCodeInput
    /**
     * Rebuild an already-paired browser codec from storage. Mutually exclusive
     * with a pairing fragment; the claim is never part of this material.
     */
    readonly resume?: ResumedBrowserSession
    /** Reject an artifact talking to a session with a different protocol. */
    readonly expectedProtocolVersion?: number
    readonly now?: () => number
}

export function createBrowserEnvelopeCodec(
    options: BrowserEnvelopeCodecOptions
): BrowserEnvelopeCodec {
    const { relay } = options
    const restored = options.resume ?? null
    const codePairing = options.codePairing ?? null
    const fragment =
        restored === null && codePairing === null
            ? (options.fragment ?? getHeldPairingFragment())
            : null
    if (restored === null && fragment === null && codePairing === null) {
        throw new SetupTransportError(
            'SETUP_SESSION_MISSING',
            'This hosted setup page was opened without a session. Enter the pairing code printed by `deployer start`, or open the printed link.'
        )
    }
    const sessionId =
        restored?.sessionId ??
        codePairing?.sessionId ??
        fragment?.sessionId ??
        ''
    if (sessionId.length === 0) {
        throw new SetupTransportError(
            'SETUP_SESSION_MISSING',
            'This hosted setup page was opened without a session. Enter the pairing code printed by `deployer start`, or open the printed link.'
        )
    }
    const linkFingerprint =
        restored === null ? (fragment?.fingerprint ?? null) : null
    const now = options.now ?? (() => Date.now())

    let prepared: Promise<void> | null =
        restored === null ? null : Promise.resolve()
    let helloAttempt: Promise<void> | null = null
    let codeAttempt: Promise<void> | null = null
    let closed = false

    /**
     * The claim is CLI-generated and fragment-only. It lives in this closure
     * only until `prepare` has computed `keyMac` and `claimProof`; it is then
     * dropped and never reaches storage, a URL or a request header.
     *
     * A code-only browser never receives the claim: it proves the short code
     * and the CLI accepts the pairing directly.
     */
    let claimToken: string | null =
        restored === null ? (fragment?.claim ?? null) : null
    let pairingCode: string | null =
        restored === null && codePairing !== null
            ? normalizePairingCode(codePairing.code)
            : null

    let sessionKey: CryptoKey | null = restored?.key ?? null
    let browserPublicKey = ''
    let browserNonce = restored?.browserNonce ?? ''
    let claimProof = ''
    let peerFingerprint: string | null = linkFingerprint
    let sessionExpiresAt = restored?.expiresAt ?? 0

    let pairedState: 'pending' | 'resolved' =
        restored === null ? 'pending' : 'resolved'
    let resolvePaired: () => void = () => undefined
    const paired =
        restored === null
            ? new Promise<void>((resolve) => {
                  resolvePaired = resolve
              })
            : Promise.resolve()

    const seenNonces = new Set<string>()
    const nonceOrder: string[] = []

    /** Highest authenticated outer sequence; persisted for resume. */
    let lastOuterSequence = restored?.lastOuterSequence ?? 0
    let hasOuterSequence = restored !== null

    /**
     * Command sequences must outlive a tab reload: the relay fences a command
     * whose `sequence` is not newer than the session's last one, and the
     * browser has no authenticated way to read that counter back. A
     * wall-clock-seeded counter is monotonic across reloads without persisting
     * session state; gaps are allowed by the relay.
     */
    let lastCommandSequence = 0

    function nextSequence(): number {
        lastCommandSequence = Math.max(now(), lastCommandSequence + 1)
        return lastCommandSequence
    }

    function requireKey(): CryptoKey {
        if (sessionKey === null) {
            throw new SetupTransportError(
                'SETUP_NOT_PAIRED',
                'The setup session has not finished pairing yet.'
            )
        }
        return sessionKey
    }

    function assertOpen(): void {
        if (closed) {
            throw new SetupTransportError(
                'SETUP_SESSION_CLOSED',
                'This setup tab closed its session. Reload the link to continue.'
            )
        }
    }

    function markPaired(): void {
        if (pairedState === 'resolved') return
        pairedState = 'resolved'
        resolvePaired()
    }

    function rememberNonce(nonce: string): void {
        if (seenNonces.has(nonce)) {
            throw new SetupTransportError(
                'SETUP_NONCE_REUSED',
                'The installer replayed an encrypted envelope. Open the setup link again.'
            )
        }
        seenNonces.add(nonce)
        nonceOrder.push(nonce)
        if (nonceOrder.length > MAX_SEEN_NONCES) {
            const oldest = nonceOrder.shift()
            if (oldest !== undefined) seenNonces.delete(oldest)
        }
    }

    async function performPrepare(signal?: AbortSignal): Promise<void> {
        assertOpen()
        const claim = claimToken
        if (claim === null && pairingCode === null) {
            throw new SetupTransportError(
                'SETUP_CLAIM_MISSING',
                'The setup link is incomplete: it does not carry the pairing claim. Enter the pairing code printed by `deployer start`, or open the printed link.'
            )
        }

        const described = await relay.session.describe(
            { query: { sessionId } },
            signal === undefined ? {} : { signal }
        )

        if (described.sessionId !== sessionId) {
            throw new SetupTransportError(
                'SETUP_SESSION_MISMATCH',
                'The relay answered for a different setup session.'
            )
        }
        if (
            options.expectedProtocolVersion !== undefined &&
            described.protocolVersion !== options.expectedProtocolVersion
        ) {
            throw new SetupTransportError(
                'SETUP_PROTOCOL_MISMATCH',
                `This setup artifact speaks protocol ${String(options.expectedProtocolVersion)}, but the installer session speaks ${String(described.protocolVersion)}. Update the artifact or use the matching CLI.`
            )
        }
        if (described.expiresAt <= now()) {
            throw new SetupTransportError(
                'SETUP_SESSION_EXPIRED',
                'This setup session has expired. Run `deployer start` again.'
            )
        }
        sessionExpiresAt = described.expiresAt

        if (claim !== null) {
            const keyMac = await hmacSha256Base64Url(
                claim,
                keyMacInput({
                    sessionId,
                    cliPublicKey: described.cliPublicKey,
                    cliNonce: described.cliNonce,
                })
            )
            if (!timingSafeEqual(keyMac, described.keyMac)) {
                throw new SetupTransportError(
                    'SETUP_KEY_MAC_INVALID',
                    'The installer identity could not be verified. Re-open the link printed by `deployer start`; do not continue on this page.'
                )
            }
        }

        const expectedFingerprint = await publicKeyFingerprint(
            described.cliPublicKey
        )
        if (
            linkFingerprint !== null &&
            normalizeFingerprint(linkFingerprint) !==
                normalizeFingerprint(expectedFingerprint)
        ) {
            throw new SetupTransportError(
                'SETUP_FINGERPRINT_MISMATCH',
                'The installer fingerprint in this link does not match the session. Re-open the link printed by `deployer start`.'
            )
        }
        peerFingerprint = expectedFingerprint

        let pair: Awaited<ReturnType<typeof generateX25519KeyPair>>
        try {
            pair = await generateX25519KeyPair()
            sessionKey = await deriveSessionKey({
                privateKey: pair.privateKey,
                peerPublicKey: described.cliPublicKey,
                sessionId,
            })
        } catch (error: unknown) {
            throw new SetupTransportError(
                'SETUP_CRYPTO_UNSUPPORTED',
                'This browser cannot derive the setup encryption key. X25519 WebCrypto is required; use a current browser over HTTPS (or localhost).',
                error
            )
        }
        if (closed) assertOpen()

        browserPublicKey = pair.publicKey
        browserNonce = base64UrlEncode(randomBytes(BROWSER_NONCE_BYTES))
        if (claim !== null) {
            claimProof = await hmacSha256Base64Url(
                claim,
                claimProofInput({
                    sessionId,
                    browserPublicKey,
                    browserNonce,
                })
            )
        }

        // The claim, when present, is never needed again. Keep it on failure so
        // a transient describe/hello error can retry; a pairing code stays in
        // memory only until the code attempt completes.
        claimToken = null
    }

    function prepare(signal?: AbortSignal): Promise<void> {
        assertOpen()
        if (prepared !== null) return prepared
        const run = performPrepare(signal)
        prepared = run
        void run.catch(() => {
            if (prepared === run) prepared = null
        })
        return run
    }

    function hello(signal?: AbortSignal): Promise<void> {
        assertOpen()
        if (restored !== null || codePairing !== null) {
            return Promise.reject(
                new SetupTransportError(
                    'SETUP_ALREADY_PAIRED',
                    'This tab already restored a paired setup session; it does not need a new hello.'
                )
            )
        }
        if (helloAttempt !== null) return helloAttempt
        const run = (async () => {
            await prepare(signal)
            const accepted = await relay.session.hello(
                {
                    sessionId,
                    browserPublicKey,
                    browserNonce,
                    claimProof,
                },
                signal === undefined ? {} : { signal }
            )
            if (!accepted.accepted) {
                throw new SetupTransportError(
                    'SETUP_PAIRING_REFUSED',
                    'The installer refused this browser. Check the CLI terminal and try the setup link again.'
                )
            }
        })()
        helloAttempt = run
        void run.catch(() => {
            if (helloAttempt === run) helloAttempt = null
        })
        return run
    }

    function submitCode(signal?: AbortSignal): Promise<void> {
        assertOpen()
        if (restored !== null) {
            return Promise.reject(
                new SetupTransportError(
                    'SETUP_ALREADY_PAIRED',
                    'This tab already restored a paired setup session; it does not need a pairing code.'
                )
            )
        }
        if (pairingCode === null) {
            return Promise.reject(
                new SetupTransportError(
                    'SETUP_PAIRING_CODE_MISSING',
                    'This setup tab has no pairing code to submit.'
                )
            )
        }
        if (codeAttempt !== null) return codeAttempt
        const run = (async () => {
            await prepare(signal)
            const code = pairingCode
            // `prepare()` runs while the code is awaited and may clear it.
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- pairingCode can change during await
            if (code === null) {
                throw new SetupTransportError(
                    'SETUP_PAIRING_CODE_MISSING',
                    'This setup tab has no pairing code to submit.'
                )
            }
            const proof = await hmacSha256Base64Url(
                code,
                codeProofInput({
                    sessionId,
                    code,
                    browserPublicKey,
                    browserNonce,
                })
            )
            const accepted = await relay.session.code(
                {
                    sessionId,
                    code,
                    browserPublicKey,
                    browserNonce,
                    proof,
                },
                signal === undefined ? {} : { signal }
            )
            if (!accepted.accepted) {
                throw new SetupTransportError(
                    'SETUP_PAIRING_REFUSED',
                    'The installer refused this pairing code. Check the code printed by `deployer start`, or open the printed link.'
                )
            }
            // The code is single-use; do not keep it after the CLI accepted it.
            pairingCode = null
        })()
        codeAttempt = run
        void run.catch(() => {
            if (codeAttempt === run) codeAttempt = null
        })
        return run
    }

    function waitForPaired(options: WaitForPairedOptions = {}): Promise<void> {
        if (pairedState === 'resolved') return Promise.resolve()
        if (closed) {
            return Promise.reject(
                new SetupTransportError(
                    'SETUP_SESSION_CLOSED',
                    'This setup tab closed its session. Reload the link to continue.'
                )
            )
        }

        const signal = options.signal
        return new Promise<void>((resolve, reject) => {
            let settled = false
            let timer: ReturnType<typeof setTimeout> | null = null

            const finish = (error?: unknown): void => {
                if (settled) return
                settled = true
                if (timer !== null) clearTimeout(timer)
                signal?.removeEventListener('abort', onAbort)
                if (error === undefined) resolve()
                else {
                    reject(
                        error instanceof Error
                            ? error
                            : new Error(
                                  typeof error === 'string'
                                      ? error
                                      : 'The setup request failed.'
                              )
                    )
                }
            }
            const onAbort = (): void => {
                finish(
                    new SetupTransportError(
                        'SETUP_PAIRING_ABORTED',
                        'Pairing was interrupted before the installer approved this browser.'
                    )
                )
            }

            timer = setTimeout(() => {
                finish(
                    new SetupTransportError(
                        'SETUP_PAIRING_TIMEOUT',
                        'The installer did not approve this browser in time. Check the CLI terminal and reload the setup link.'
                    )
                )
            }, options.timeoutMs ?? PAIRING_TIMEOUT_MS)

            if (signal !== undefined) {
                if (signal.aborted) {
                    onAbort()
                    return
                }
                signal.addEventListener('abort', onAbort, { once: true })
            }

            void paired.then(() => {
                finish()
            })
        })
    }

    async function pair(pairOptions: PairOptions = {}): Promise<void> {
        if (restored !== null) return
        await prepare(pairOptions.signal)
        // Subscribe before the proof call: the CLI's sealed `paired` is
        // published on this iterator, whichever pairing path was used.
        await pairOptions.beforeHello?.()
        if (codePairing !== null) {
            await submitCode(pairOptions.signal)
        } else {
            await hello(pairOptions.signal)
        }
        await waitForPaired({
            ...(pairOptions.signal === undefined
                ? {}
                : { signal: pairOptions.signal }),
        })
    }

    async function sealRequest(
        input: SealedRequestInput
    ): Promise<BuiltRequest> {
        assertOpen()
        await prepare()

        const requestId = input.requestId ?? crypto.randomUUID()
        const payload = innerRequestSchema.parse({
            type: 'request',
            requestId,
            procedure: input.procedure,
            input: input.input,
        })
        const sequence = nextSequence()
        const expiresAt = now() + REQUEST_TTL_MS
        const aad = envelopeAad({
            sessionId,
            kind: REQUEST_KIND,
            sequence,
            expiresAt,
        })
        const sealed = await sealJson(requireKey(), payload, aad)

        return {
            requestId,
            envelope: {
                sessionId,
                kind: REQUEST_KIND,
                sequence,
                expiresAt,
                nonce: sealed.nonce,
                ciphertext: sealed.ciphertext,
            },
        }
    }

    async function openEnvelope(
        envelope: SealedEnvelope
    ): Promise<InnerPayload> {
        assertOpen()
        await prepare()

        if (envelope.sessionId !== sessionId) {
            throw new SetupTransportError(
                'SETUP_ENVELOPE_INVALID',
                'The installer sent an envelope for a different setup session.'
            )
        }
        if (envelope.expiresAt + ENVELOPE_CLOCK_SKEW_MS < now()) {
            throw new SetupTransportError(
                'SETUP_ENVELOPE_EXPIRED',
                'The installer sent an expired envelope.'
            )
        }
        if (hasOuterSequence && envelope.sequence <= lastOuterSequence) {
            throw new SetupTransportError(
                'SETUP_STALE_ENVELOPE',
                'The installer replayed an envelope this tab already applied.'
            )
        }

        let payload: unknown
        try {
            payload = await openJson(
                requireKey(),
                envelope,
                envelopeAad(envelope)
            )
        } catch (error: unknown) {
            if (error instanceof SetupTransportError) throw error
            throw new SetupTransportError(
                'SETUP_ENVELOPE_INVALID',
                'The installer sent an envelope this browser could not authenticate.',
                error
            )
        }
        // Only consume a nonce after the tag verifies, so a forged envelope
        // cannot poison the replay cache for a later authentic one.
        rememberNonce(envelope.nonce)

        const parsed = innerPayloadSchema.safeParse(payload)
        if (!parsed.success) {
            throw new SetupTransportError(
                'SETUP_ENVELOPE_INVALID',
                'The installer sent an inner payload this artifact does not understand.'
            )
        }

        if (parsed.data.type === 'paired') {
            if (parsed.data.sessionId !== sessionId) {
                throw new SetupTransportError(
                    'SETUP_ENVELOPE_INVALID',
                    'The installer paired a different setup session.'
                )
            }
            markPaired()
        }

        lastOuterSequence = envelope.sequence
        hasOuterSequence = true
        return parsed.data
    }

    function close(): void {
        closed = true
        sessionKey = null
        claimToken = null
        pairingCode = null
    }

    return {
        sessionId,
        get resumed() {
            return restored !== null
        },
        get lastOuterSequence() {
            return lastOuterSequence
        },
        get resumeMaterial() {
            if (closed || sessionKey === null || browserNonce.length === 0) {
                return null
            }
            // Persist only a genuinely paired session, never a key that is
            // still waiting for the CLI's sealed acceptance.
            if (restored === null && pairedState !== 'resolved') return null
            return {
                sessionId,
                key: sessionKey,
                browserNonce,
                expiresAt: sessionExpiresAt,
            }
        },
        get fingerprint() {
            return peerFingerprint
        },
        prepare,
        hello,
        submitCode,
        waitForPaired,
        pair,
        sealRequest,
        openEnvelope,
        close,
    }
}

/** The MAC comparison does not need to leak its first differing position. */
function timingSafeEqual(left: string, right: string): boolean {
    if (left.length !== right.length) return false
    let difference = 0
    for (let index = 0; index < left.length; index += 1) {
        difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
    }
    return difference === 0
}

/** Accept `ab:cd:12:34`, `abcd1234` and upper-case forms from the CLI link. */
function normalizeFingerprint(value: string): string {
    return value.toLowerCase().replace(/[^0-9a-f]/g, '')
}
