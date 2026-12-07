import { createORPCClient, ORPCError, type ClientContext } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'

import type { SealedEnvelope, SetupEvent } from '@deployer/setup-contracts'
import { setupRelayContract } from '@deployer/setup-contracts'
import { setupEventSchema } from '@deployer/setup-contracts'
import type { InnerPayload, InnerResponse } from '@deployer/setup-e2e'

import { SetupTransportError } from '@/lib/errors'
import type { SetupRuntimeConfig } from '@/runtime-config'

import {
    createBrowserEnvelopeCodec,
    type BrowserEnvelopeCodec,
    type RelayClient,
} from './envelope-codec'
import { toAsyncIterable } from './event-source'
import { getHeldPairingFragment } from './pairing'
import {
    clearActivePersistedSession,
    clearPersistedSession,
    readPersistedSession,
    relayOriginOf,
    writePersistedSession,
    type PersistedSetupSession,
} from './session-store'

import type {
    SetupDestinationView,
    SetupMeshChannel,
    SetupPreflightReport,
    SetupProbeInput,
    SetupProbeResult,
    SetupSessionChannel,
    SetupSessionDraft,
    SetupSessionHealth,
    SetupSnapshot,
    SetupStreamEvent,
    SetupStreamOptions,
    SetupUpdateInput,
    SetupValidationView,
} from './session-channel'

export type { RelayClient }

/** A command response is unary and the engine owns it; cap the browser wait. */
const REQUEST_DEADLINE_MS = 25_000

/** Enough to bridge a short UI pause or a stream restart; not a history log. */
const EVENT_BUFFER_LIMIT = 2_000

/** Coalesce IndexedDB writes while progress events stream. */
const PERSIST_DEBOUNCE_MS = 250

const SESSION_REJECTION_CODES = new Set([
    'NOT_FOUND',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'SESSION_EXPIRED',
    'SESSION_CLOSED',
    'SESSION_NOT_FOUND',
])

export interface HostedChannelOptions {
    readonly config: SetupRuntimeConfig
    /** Test/embedding seam. Hosted mode defaults to the browser E2E codec. */
    readonly codec?: BrowserEnvelopeCodec
    /** Test/embedding seam. Production uses the runtime document's relay URL. */
    readonly relay?: RelayClient
}

/**
 * The inner procedures the hosted adapter may dispatch. The name is the
 * plaintext `InnerRequest.procedure`; the relay never sees it.
 */
type HostedProcedure =
    | 'session.snapshot'
    | 'session.draft'
    | 'session.update'
    | 'session.validate'
    | 'session.apply'
    | 'session.cancel'
    | 'session.retry'
    | 'session.preflight'
    | 'session.probeDatabase'
    | 'session.destination'
    | 'session.health'
    | 'session.mesh.status'
    | 'session.mesh.join'
    | 'session.mesh.token'

interface Deferred<T> {
    readonly promise: Promise<T>
    resolve(value: T): void
    reject(error: unknown): void
}

function createDeferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise
        reject = rejectPromise
    })
    return { promise, resolve, reject }
}

interface StreamSubscriber {
    readonly queue: SetupEvent[]
    wake: (() => void) | null
    failure: SetupTransportError | null
    done: boolean
}

interface PumpEntry {
    readonly open: Promise<void>
    /** The codec whose key this subscription decrypts with. */
    readonly codec: BrowserEnvelopeCodec
    /** Cancels only this subscription when the channel switches codecs. */
    readonly controller: AbortController
    readonly detachLifetime: () => void
}

function createHttpLink(baseUrl: string) {
    return new OpenAPILink<ClientContext>(setupRelayContract, {
        origin: baseUrl,
        // The relay mints a `__Host-` routing cookie on `session.describe`;
        // every later call and the SSE subscription must send it.
        fetch: (url, init) =>
            fetch(url, {
                ...init,
                credentials: 'include',
            }),
    })
}

function withDeadline<T>(
    promise: Promise<T>,
    milliseconds: number,
    timeout: SetupTransportError
): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(timeout)
        }, milliseconds)
        promise.then(
            (value) => {
                clearTimeout(timer)
                resolve(value)
            },
            (error: unknown) => {
                clearTimeout(timer)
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
        )
    })
}

/**
 * Hosted adapter over the outer `setupRelayContract`.
 *
 * Every inner `setupSessionContract` call is sealed into one
 * `session.command` envelope. The relay answers `{ accepted }` immediately;
 * the CLI's sealed `{ type: 'response', requestId, ... }` arrives on the same
 * `session.events` iterator as progress events. One background subscription
 * feeds both the pending-request table and the UI stream, so a response cannot
 * be lost between two `events()` calls.
 */
export function createHostedChannel(
    options: HostedChannelOptions
): SetupSessionChannel {
    const { config } = options
    const relay: RelayClient | null =
        options.relay ??
        (config.transport.kind === 'orpc-http'
            ? createORPCClient(createHttpLink(config.transport.baseUrl))
            : null)

    const lifetime = new AbortController()
    let closed = false

    let codec: BrowserEnvelopeCodec | null = options.codec ?? null
    let pairing: Promise<BrowserEnvelopeCodec> | null = null
    let pairingAttempt: AbortController | null = null
    let pump: PumpEntry | null = null

    const pending = new Map<string, Deferred<InnerResponse>>()
    const subscribers = new Set<StreamSubscriber>()
    const buffered: SetupEvent[] = []

    /**
     * Resume is one record per relay origin. It never contains the claim,
     * plaintext setup data or secrets.
     */
    const relayOrigin =
        config.transport.kind === 'orpc-http'
            ? relayOriginOf(config.transport.baseUrl)
            : null
    let persistenceCleared = false
    let persistTimer: ReturnType<typeof setTimeout> | null = null
    let persistenceChain: Promise<void> = Promise.resolve()
    let pageHideInstalled = false

    /**
     * The relay fences commands by `sequence`; two concurrent reads must not
     * race their sequence assignment and arrival order. Seal and send one
     * command at a time, while many responses may still be pending.
     */
    let sendChain: Promise<void> = Promise.resolve()

    function enqueueSend<T>(task: () => Promise<T>): Promise<T> {
        const run = sendChain.then(task, task)
        sendChain = run.then(
            () => undefined,
            () => undefined
        )
        return run
    }

    function requireRelay(): RelayClient {
        if (relay === null) {
            throw new SetupTransportError(
                'SETUP_HOSTED_TRANSPORT_UNSUPPORTED',
                'Hosted setup requires an oRPC HTTP relay transport in setup-runtime.json.'
            )
        }
        return relay
    }

    function closedError(): SetupTransportError {
        return new SetupTransportError(
            'SETUP_SESSION_CLOSED',
            'This setup tab closed its session. Reload the link to continue.'
        )
    }

    function missingSessionError(cause?: unknown): SetupTransportError {
        return new SetupTransportError(
            'SETUP_SESSION_MISSING',
            'This tab no longer has a paired setup session. Run `deployer start` again and open the printed link.',
            cause
        )
    }

    function isSessionRejection(error: unknown): boolean {
        let code: unknown
        if (error instanceof ORPCError) {
            code = error.code
        } else if (typeof error === 'object' && error !== null) {
            code = (error as { code?: unknown }).code
        }
        return typeof code === 'string' && SESSION_REJECTION_CODES.has(code)
    }

    function streamFailure(error: unknown): SetupTransportError {
        if (error instanceof SetupTransportError) return error
        if (isSessionRejection(error)) return missingSessionError(error)
        return new SetupTransportError(
            'SETUP_RELAY_UNAVAILABLE',
            'The hosted setup stream stopped. The installer may still be running; reconnect to continue.',
            error
        )
    }

    function enqueuePersistence(task: () => Promise<void>): Promise<void> {
        persistenceChain = persistenceChain.then(task, task)
        return persistenceChain
    }

    function persistCurrentSession(): Promise<void> {
        if (persistenceCleared || relayOrigin === null) {
            return Promise.resolve()
        }
        const activeCodec = codec
        const material = activeCodec?.resumeMaterial
        if (
            activeCodec === null ||
            material === null ||
            material === undefined
        ) {
            return Promise.resolve()
        }
        // The record is only as safe as the key clone; never persist an
        // exportable key, even if a future codec returns one.
        if (material.key.extractable) return Promise.resolve()
        const record: PersistedSetupSession = {
            relayOrigin,
            sessionId: material.sessionId,
            key: material.key,
            browserNonce: material.browserNonce,
            lastOuterSequence: activeCodec.lastOuterSequence,
            expiresAt: material.expiresAt,
            savedAt: Date.now(),
        }
        return enqueuePersistence(() => writePersistedSession(record))
    }

    function schedulePersist(): void {
        if (persistenceCleared || relayOrigin === null) return
        if (persistTimer !== null) return
        persistTimer = setTimeout(() => {
            persistTimer = null
            void persistCurrentSession()
        }, PERSIST_DEBOUNCE_MS)
    }

    async function forgetPersistedSession(): Promise<void> {
        if (persistenceCleared) return
        persistenceCleared = true
        if (persistTimer !== null) {
            clearTimeout(persistTimer)
            persistTimer = null
        }
        if (relayOrigin === null) return
        const sessionId = codec?.sessionId ?? null
        await enqueuePersistence(() =>
            sessionId === null
                ? clearActivePersistedSession(relayOrigin)
                : clearPersistedSession(relayOrigin, sessionId)
        )
    }

    function onPageHide(): void {
        void persistCurrentSession()
    }

    function installPageHideFlush(): void {
        if (pageHideInstalled || typeof window === 'undefined') return
        pageHideInstalled = true
        window.addEventListener('pagehide', onPageHide)
    }

    function removePageHideFlush(): void {
        if (!pageHideInstalled || typeof window === 'undefined') return
        pageHideInstalled = false
        window.removeEventListener('pagehide', onPageHide)
    }

    async function loadCodec(): Promise<BrowserEnvelopeCodec> {
        if (codec !== null) return codec
        const activeRelay = requireRelay()
        const fragment = getHeldPairingFragment()
        if (fragment !== null) {
            codec = createBrowserEnvelopeCodec({
                relay: activeRelay,
                fragment,
                expectedProtocolVersion: config.protocolVersion,
            })
            return codec
        }
        if (relayOrigin === null) throw missingSessionError()
        const record = await readPersistedSession(relayOrigin)
        if (record === null) throw missingSessionError()
        codec = createBrowserEnvelopeCodec({
            relay: activeRelay,
            resume: {
                sessionId: record.sessionId,
                key: record.key,
                browserNonce: record.browserNonce,
                lastOuterSequence: record.lastOuterSequence,
                expiresAt: record.expiresAt,
            },
            expectedProtocolVersion: config.protocolVersion,
        })
        return codec
    }

    async function abandonResumedCodec(
        activeCodec: BrowserEnvelopeCodec
    ): Promise<void> {
        await forgetPersistedSession()
        if (codec === activeCodec) codec = null
    }

    async function resumeSession(
        activeCodec: BrowserEnvelopeCodec,
        signal: AbortSignal
    ): Promise<void> {
        const activeRelay = requireRelay()
        let described: Awaited<ReturnType<RelayClient['session']['describe']>>
        try {
            described = await activeRelay.session.describe(
                { query: { sessionId: activeCodec.sessionId } },
                { signal }
            )
        } catch (error: unknown) {
            if (isSessionRejection(error)) {
                await abandonResumedCodec(activeCodec)
                throw missingSessionError(error)
            }
            throw error
        }

        if (
            described.sessionId !== activeCodec.sessionId ||
            described.expiresAt <= Date.now()
        ) {
            await abandonResumedCodec(activeCodec)
            throw missingSessionError()
        }
        if (described.protocolVersion !== config.protocolVersion) {
            throw new SetupTransportError(
                'SETUP_PROTOCOL_MISMATCH',
                `This setup artifact speaks protocol ${String(config.protocolVersion)}, but the restored installer session speaks ${String(described.protocolVersion)}.`
            )
        }

        try {
            // No hello/paired: the persisted key already is the paired key.
            await ensureSubscribed(activeCodec)
        } catch (error: unknown) {
            if (
                error instanceof SetupTransportError &&
                error.code === 'SETUP_SESSION_MISSING'
            ) {
                await abandonResumedCodec(activeCodec)
                throw missingSessionError(error)
            }
            throw error
        }
        installPageHideFlush()
    }

    function failPending(error: unknown): void {
        for (const waiter of pending.values()) waiter.reject(error)
        pending.clear()
    }

    function publishEvent(event: SetupEvent): void {
        buffered.push(event)
        if (buffered.length > EVENT_BUFFER_LIMIT) {
            buffered.splice(0, buffered.length - EVENT_BUFFER_LIMIT)
        }
        for (const subscriber of subscribers) {
            subscriber.queue.push(event)
            const wake = subscriber.wake
            subscriber.wake = null
            wake?.()
        }
    }

    function endStream(failure: SetupTransportError | null): void {
        for (const subscriber of subscribers) {
            if (failure !== null) subscriber.failure = failure
            subscriber.done = true
            const wake = subscriber.wake
            subscriber.wake = null
            wake?.()
        }
    }

    function isTerminalStatus(status: string): boolean {
        return (
            status === 'succeeded' ||
            status === 'failed' ||
            status === 'cancelled'
        )
    }

    function isTerminalEvent(event: SetupEvent): boolean {
        switch (event.type) {
            case 'snapshot':
                return isTerminalStatus(event.snapshot.status)
            case 'state':
            case 'terminal':
                return isTerminalStatus(event.status)
            default:
                return false
        }
    }

    function dispatch(payload: InnerPayload): void {
        switch (payload.type) {
            case 'response': {
                const waiter = pending.get(payload.requestId)
                if (waiter === undefined) return
                pending.delete(payload.requestId)
                waiter.resolve(payload)
                return
            }
            case 'event': {
                const parsed = setupEventSchema.safeParse(payload.event)
                if (!parsed.success) return
                publishEvent(parsed.data)
                if (isTerminalEvent(parsed.data)) {
                    void forgetPersistedSession()
                }
                return
            }
            case 'paired':
            case 'request':
                // `paired` is resolved inside the codec. A browser never
                // receives an inner request.
                return
        }
    }

    async function ingest(
        activeCodec: BrowserEnvelopeCodec,
        envelope: SealedEnvelope
    ): Promise<void> {
        let payload: InnerPayload
        try {
            payload = await activeCodec.openEnvelope(envelope)
        } catch {
            // A malformed, replayed or expired envelope is dropped. Never
            // render ciphertext and never let one bad frame end the stream.
            return
        }
        // The codec advanced its highest authenticated outer sequence. A
        // response can be the last message before a reload, so make its
        // sequence durable before resolving the waiter; events coalesce.
        if (payload.type === 'response') {
            await persistCurrentSession()
        } else {
            schedulePersist()
        }
        dispatch(payload)
    }

    async function runPump(
        activeCodec: BrowserEnvelopeCodec,
        entry: PumpEntry,
        open: Deferred<void>
    ): Promise<void> {
        let started = false
        try {
            const iterator = await requireRelay().session.events(
                { query: { sessionId: activeCodec.sessionId } },
                { signal: entry.controller.signal }
            )
            started = true
            open.resolve(undefined)
            for await (const envelope of toAsyncIterable<SealedEnvelope>(
                iterator
            )) {
                if (closed) break
                await ingest(activeCodec, envelope)
            }
            if (!closed) {
                failPending(
                    new SetupTransportError(
                        'SETUP_RELAY_UNAVAILABLE',
                        'The hosted setup stream ended before the request was answered. Reconnect to continue.'
                    )
                )
                endStream(null)
            }
        } catch (error: unknown) {
            if (closed) return
            // A codec switch aborts the old pump on purpose. It must not fail
            // the new session's pending requests or abort its pairing attempt.
            if (entry.controller.signal.aborted) {
                if (!started) {
                    open.reject(
                        new SetupTransportError(
                            'SETUP_SESSION_SWITCHED',
                            'This setup tab switched to a different pairing session.'
                        )
                    )
                }
                return
            }
            const failure = streamFailure(error)
            if (!started) open.reject(failure)
            if (failure.code === 'SETUP_SESSION_MISSING') {
                void forgetPersistedSession()
            }
            // A pairing wait cannot complete if the only channel that carries
            // `session.paired` is gone. End it now so the UI can retry instead
            // of waiting for the human timeout.
            pairingAttempt?.abort()
            failPending(failure)
            endStream(failure)
        } finally {
            entry.detachLifetime()
            entry.controller.abort()
            if (pump === entry) pump = null
        }
    }

    function ensureSubscribed(
        activeCodec: BrowserEnvelopeCodec
    ): Promise<void> {
        if (closed) return Promise.reject(closedError())
        if (pump !== null) {
            if (pump.codec === activeCodec) return pump.open
            // A previous codec's subscription must not keep running: it would
            // decrypt with the wrong key and rotate the routing cookie twice.
            pump.controller.abort()
            pump = null
        }

        const open = createDeferred<undefined>()
        const controller = new AbortController()
        const onLifetimeAbort = (): void => {
            controller.abort()
        }
        lifetime.signal.addEventListener('abort', onLifetimeAbort, {
            once: true,
        })
        const entry: PumpEntry = {
            open: open.promise,
            codec: activeCodec,
            controller,
            detachLifetime: () => {
                lifetime.signal.removeEventListener('abort', onLifetimeAbort)
            },
        }
        pump = entry
        void runPump(activeCodec, entry, open)
        return open.promise
    }

    /**
     * Pair with the CLI-generated short code when this page has no claim
     * fragment and no resume record. The codec performs `session.describe`,
     * derives the E2E key and calls `session.code`; the sealed `paired` event
     * arrives on the same subscription the normal channel uses.
     */
    async function pairWithCode(input: {
        readonly sessionId: string
        readonly code: string
    }): Promise<void> {
        if (closed) throw closedError()
        const activeRelay = requireRelay()
        const sessionId = input.sessionId.trim()
        const code = input.code.trim()
        if (sessionId.length === 0 || code.length === 0) {
            throw new SetupTransportError(
                'SETUP_PAIRING_CODE_MISSING',
                'Enter both the session ID from the setup link and the pairing code printed by `deployer start`.'
            )
        }

        pairingAttempt?.abort()
        if (persistTimer !== null) {
            clearTimeout(persistTimer)
            persistTimer = null
        }
        if (codec !== null) codec.close()
        codec = null
        pairing = null
        // A cleared old record must not suppress this tab's new session.
        persistenceCleared = false

        const next = createBrowserEnvelopeCodec({
            relay: activeRelay,
            codePairing: { sessionId, code },
            expectedProtocolVersion: config.protocolVersion,
        })
        codec = next
        const attempt = new AbortController()
        pairingAttempt = attempt
        const onLifetimeAbort = (): void => {
            attempt.abort()
        }
        lifetime.signal.addEventListener('abort', onLifetimeAbort, {
            once: true,
        })

        try {
            await next.pair({
                signal: attempt.signal,
                // Subscribe before `session.code`: the CLI's sealed
                // `paired` is published on this iterator.
                beforeHello: () => ensureSubscribed(next),
            })
            await persistCurrentSession()
            installPageHideFlush()
            pairing = Promise.resolve(next)
        } catch (error: unknown) {
            next.close()
            if (codec === next) codec = null
            pairing = null
            throw error
        } finally {
            lifetime.signal.removeEventListener('abort', onLifetimeAbort)
            if (pairingAttempt === attempt) pairingAttempt = null
        }
    }

    function ensurePairing(): Promise<BrowserEnvelopeCodec> {
        if (closed) return Promise.reject(closedError())
        if (pairing !== null) return pairing

        const attempt = new AbortController()
        pairingAttempt = attempt
        const onLifetimeAbort = (): void => {
            attempt.abort()
        }
        lifetime.signal.addEventListener('abort', onLifetimeAbort, {
            once: true,
        })

        const started = (async () => {
            const activeCodec = await loadCodec()
            if (activeCodec.resumed) {
                // No hello/paired: reuse the persisted pairing and just
                // reattach the shared event iterator.
                await resumeSession(activeCodec, attempt.signal)
            } else {
                await activeCodec.pair({
                    signal: attempt.signal,
                    // Subscribe before `session.hello`: the CLI's sealed
                    // `session.paired` is published on this iterator.
                    beforeHello: () => ensureSubscribed(activeCodec),
                })
                await persistCurrentSession()
                installPageHideFlush()
            }
            return activeCodec
        })()
        pairing = started

        const cleanup = (): void => {
            lifetime.signal.removeEventListener('abort', onLifetimeAbort)
            if (pairingAttempt === attempt) pairingAttempt = null
        }
        void started.then(
            () => {
                cleanup()
            },
            () => {
                cleanup()
                if (pairing === started) pairing = null
            }
        )
        return started
    }

    async function request<T>(
        procedure: HostedProcedure,
        input: unknown
    ): Promise<T> {
        if (closed) throw closedError()
        const activeCodec = await ensurePairing()
        await ensureSubscribed(activeCodec)

        const waiter = createDeferred<InnerResponse>()
        // The command can fail before the response deadline attaches; keep a
        // rejection from becoming unhandled while still rejecting the waiter.
        void waiter.promise.catch(() => undefined)
        let requestId: string | null = null

        try {
            let accepted: { readonly accepted: boolean }
            try {
                accepted = await enqueueSend(async () => {
                    const sealed = await activeCodec.sealRequest({
                        procedure,
                        input,
                    })
                    requestId = sealed.requestId
                    pending.set(sealed.requestId, waiter)
                    return requireRelay().session.command(sealed.envelope)
                })
            } catch (error: unknown) {
                if (isSessionRejection(error)) {
                    await forgetPersistedSession()
                    if (activeCodec.resumed && codec === activeCodec) {
                        codec = null
                        pairing = null
                    }
                    throw missingSessionError(error)
                }
                throw error
            }
            if (!accepted.accepted) {
                throw new SetupTransportError(
                    'SETUP_COMMAND_REFUSED',
                    'The installer did not accept the request. It may still be starting; try again.'
                )
            }

            const response = await withDeadline(
                waiter.promise,
                REQUEST_DEADLINE_MS,
                new SetupTransportError(
                    'SETUP_REQUEST_TIMEOUT',
                    `The installer did not answer ${procedure} in time.`
                )
            )
            if (!response.ok) {
                throw new SetupTransportError(
                    response.error?.code ?? 'SETUP_INNER_ERROR',
                    response.error?.message ??
                        'The installer rejected the request.'
                )
            }
            return response.output as T
        } finally {
            // `sealRequest` can throw before it has assigned a request id.
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- assigned inside try
            if (requestId !== null) pending.delete(requestId)
        }
    }

    async function requestSnapshot(
        procedure:
            | 'session.snapshot'
            | 'session.update'
            | 'session.apply'
            | 'session.cancel'
            | 'session.retry',
        input: unknown
    ): Promise<SetupSnapshot> {
        const snapshot = await request<SetupSnapshot>(procedure, input)
        if (isTerminalStatus(snapshot.status)) {
            void forgetPersistedSession()
        }
        return snapshot
    }

    function waitForSubscriber(
        subscriber: StreamSubscriber,
        signal: AbortSignal
    ): Promise<void> {
        return new Promise<void>((resolve) => {
            let settled = false
            const wake = (): void => {
                if (settled) return
                settled = true
                signal.removeEventListener('abort', wake)
                if (subscriber.wake === wake) subscriber.wake = null
                resolve()
            }
            subscriber.wake = wake
            signal.addEventListener('abort', wake, { once: true })
            if (signal.aborted) wake()
        })
    }

    const mesh: SetupMeshChannel = {
        status: () => request('session.mesh.status', {}),
        join: (input) => request('session.mesh.join', input),
        token: (input) => request('session.mesh.token', input),
    }

    async function closeChannel(): Promise<void> {
        if (closed) return
        closed = true
        lifetime.abort()
        failPending(closedError())
        endStream(null)
        removePageHideFlush()
        pump = null
        if (persistTimer !== null) {
            clearTimeout(persistTimer)
            persistTimer = null
        }
        if (!persistenceCleared) {
            await persistCurrentSession()
        } else {
            // A terminal/unpair clear may still be in flight; do not let
            // `close` finish before the record is actually gone.
            await persistenceChain
        }
        codec?.close()
    }

    return {
        mode: 'hosted',
        transportLabel:
            config.transport.kind === 'orpc-http'
                ? `hosted relay ${config.transport.baseUrl}`
                : 'hosted relay (unsupported transport)',

        snapshot: () => requestSnapshot('session.snapshot', {}),
        draft: () => request<SetupSessionDraft>('session.draft', {}),

        async *events(
            streamOptions: SetupStreamOptions
        ): AsyncIterable<SetupStreamEvent> {
            const activeCodec = await ensurePairing()
            await ensureSubscribed(activeCodec)
            if (closed || streamOptions.signal.aborted) return

            const subscriber: StreamSubscriber = {
                queue: [],
                wake: null,
                failure: null,
                done: false,
            }
            subscribers.add(subscriber)
            const seen = new Set<number>()
            const afterSequence = streamOptions.afterSequence

            try {
                // Replay what this channel already decrypted while the UI was
                // not listening. A fresh subscription (no afterSequence) starts
                // live, letting the engine's snapshot be authoritative.
                if (afterSequence !== undefined) {
                    for (const event of [...buffered]) {
                        if (event.sequence <= afterSequence) continue
                        if (seen.has(event.sequence)) continue
                        seen.add(event.sequence)
                        yield event
                    }
                }

                for (;;) {
                    // Both flags can change while `waitForSubscriber` awaits.
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- abort can land during await
                    if (closed || streamOptions.signal.aborted) return
                    const next = subscriber.queue.shift()
                    if (next !== undefined) {
                        if (
                            afterSequence !== undefined &&
                            next.sequence <= afterSequence
                        ) {
                            continue
                        }
                        if (seen.has(next.sequence)) continue
                        seen.add(next.sequence)
                        yield next
                        continue
                    }
                    if (subscriber.failure !== null) throw subscriber.failure
                    if (subscriber.done) return
                    await waitForSubscriber(subscriber, streamOptions.signal)
                }
            } finally {
                subscribers.delete(subscriber)
            }
        },

        update: (input: SetupUpdateInput) =>
            requestSnapshot('session.update', input),
        validate: (input) =>
            request<SetupValidationView>('session.validate', input),
        apply: (input) => requestSnapshot('session.apply', input),
        cancel: (input) => requestSnapshot('session.cancel', input),
        retry: (input) => requestSnapshot('session.retry', input),

        preflight: () => request<SetupPreflightReport>('session.preflight', {}),
        probeDatabase: (input: SetupProbeInput) =>
            request<SetupProbeResult>('session.probeDatabase', input),
        destination: () =>
            request<SetupDestinationView>('session.destination', {}),
        health: () => request<SetupSessionHealth>('session.health', {}),
        mesh,

        pairWithCode,

        async unpair(): Promise<void> {
            await forgetPersistedSession()
            await closeChannel()
        },

        close: closeChannel,
    }
}
