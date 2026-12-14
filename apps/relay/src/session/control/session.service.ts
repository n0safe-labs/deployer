import { ORPCError } from '@orpc/client'
import { Context, Effect, Stream } from 'effect'

import {
    browserCookie,
    hashesMatch,
    hashSecret,
    mintBrowserTicket,
    mintTunnelCredential,
    readBearer,
    readCookie,
} from '../../crypto/relay-secrets'

import type { SessionFanoutShape } from '../fanout/session-fanout'
import type { SessionStoreShape } from '../store/session-store'
import type {
    RelayAccepted,
    RelayCodeInput,
    RelayCreateSessionInput,
    RelayCreateSessionOutput,
    RelayDescribeOutput,
    RelayDescribeResult,
    RelayEventEnvelope,
    RelayHelloInput,
    RelayRevokeInput,
    RelaySessionRecord,
    RelaySessionStorePatch,
    RelayStatusOutput,
    RelayTunnelEntry,
} from '../store/session.types'
import type { RelayConfigShape } from '../../config/relay-config'
import type { RelayMetricsShape } from '../../metrics/relay-metrics'
import type { RelayHttpRequest } from '../../relay-context'
import type { TunnelRegistryShape } from '../../tunnel/registry/tunnel-registry'
import type { ORPCErrorCode } from '@orpc/client'

/** Every failure on this surface is an oRPC error, mapped by the boundary. */
export type RelayOrpcError = ORPCError<ORPCErrorCode, unknown>

export type SessionServiceShape = {
    readonly create: (
        input: RelayCreateSessionInput
    ) => Effect.Effect<RelayCreateSessionOutput, RelayOrpcError>
    readonly describe: (
        sessionId: string
    ) => Effect.Effect<RelayDescribeResult, RelayOrpcError>
    readonly hello: (
        input: RelayHelloInput,
        request: RelayHttpRequest
    ) => Effect.Effect<RelayAccepted, RelayOrpcError>
    readonly code: (
        input: RelayCodeInput,
        request: RelayHttpRequest
    ) => Effect.Effect<RelayAccepted, RelayOrpcError>
    readonly status: (
        sessionId: string,
        request: RelayHttpRequest
    ) => Effect.Effect<RelayStatusOutput, RelayOrpcError>
    readonly command: (
        envelope: RelayEventEnvelope,
        request: RelayHttpRequest
    ) => Effect.Effect<RelayAccepted, RelayOrpcError>
    readonly events: (
        sessionId: string,
        afterSequence: number,
        request: RelayHttpRequest
    ) => Effect.Effect<Stream.Stream<RelayEventEnvelope>, RelayOrpcError>
    readonly revoke: (
        input: RelayRevokeInput,
        request: RelayHttpRequest
    ) => Effect.Effect<RelayAccepted, RelayOrpcError>
    readonly attachCli: (
        sessionId: string
    ) => Effect.Effect<RelaySessionRecord | null>
    readonly detachCli: (sessionId: string) => Effect.Effect<void>
    readonly recordEvent: (envelope: RelayEventEnvelope) => Effect.Effect<void>
    readonly reap: () => Effect.Effect<void>
}

class SessionServiceImpl implements SessionServiceShape {
    constructor(
        private readonly config: RelayConfigShape,
        private readonly store: SessionStoreShape,
        private readonly fanout: SessionFanoutShape,
        private readonly registry: TunnelRegistryShape,
        private readonly metrics: RelayMetricsShape
    ) {}

    create(
        input: RelayCreateSessionInput
    ): Effect.Effect<RelayCreateSessionOutput, RelayOrpcError> {
        return Effect.gen({ self: this }, function* () {
            const now = Date.now()

            if (
                !this.config.supportedProtocols.includes(input.protocolVersion)
            ) {
                return yield* fail(
                    'PRECONDITION_FAILED',
                    `Unsupported configurator protocol ${String(input.protocolVersion)}`
                )
            }
            if (input.expiresAt <= now) {
                return yield* fail(
                    'BAD_REQUEST',
                    'expiresAt must be in the future'
                )
            }
            if (input.expiresAt - now > this.config.sessionMaxTtlMs) {
                return yield* fail(
                    'BAD_REQUEST',
                    'expiresAt exceeds the relay session TTL'
                )
            }

            const existing = yield* this.store.get(input.sessionId)
            if (existing !== null) {
                if (
                    existing.idempotencyKey !== input.idempotencyKey ||
                    existing.keyMac !== input.keyMac
                ) {
                    return yield* fail(
                        'CONFLICT',
                        'sessionId already belongs to another session'
                    )
                }
                if (isTerminal(existing.state)) {
                    return yield* fail(
                        'CONFLICT',
                        'sessionId already completed or expired'
                    )
                }
                // Same idempotency key and same public descriptor: rotate the
                // one-shot tunnel credential and return it once, without ever
                // persisting the plaintext.
                const credential = mintTunnelCredential()
                const updated =
                    (yield* this.store.update(input.sessionId, {
                        tunnelHash: hashSecret(
                            this.config.credentialPepper,
                            credential
                        ),
                        idleExpiresAt: now + this.config.cliAttachGraceMs,
                        lastFrameAt: now,
                    })) ?? existing
                this.metrics.increment(
                    'relay_session_credentials_rotated_total'
                )
                return toCreateOutput(updated, credential, this.config)
            }

            const sameKey = yield* this.store.findByIdempotencyKey(
                input.idempotencyKey
            )
            if (sameKey !== null) {
                return yield* fail(
                    'CONFLICT',
                    'idempotencyKey already belongs to another session'
                )
            }

            const tunnelCredential = mintTunnelCredential()
            const record: RelaySessionRecord = {
                id: input.sessionId,
                state: 'created',
                protocolVersion: input.protocolVersion,
                uiVersion: input.uiVersion,
                deploymentVersion: input.deploymentVersion,
                mode: input.mode,
                claimCommitment: input.claimCommitment ?? null,
                keyMac: input.keyMac,
                cliPublicKey: input.cliPublicKey,
                cliNonce: input.cliNonce,
                idempotencyKey: input.idempotencyKey,
                tunnelHash: hashSecret(
                    this.config.credentialPepper,
                    tunnelCredential
                ),
                browserCookieHash: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: input.expiresAt,
                idleExpiresAt: now + this.config.cliAttachGraceMs,
                cliConnectedAt: null,
                browserConnectedAt: null,
                pairedAt: null,
                completedAt: null,
                terminalAt: null,
                lastFrameAt: now,
                lastCommandSequence: 0,
                lastEventSequence: 0,
                handshakeAttempts: 0,
                handshakeLockedUntil: null,
                commandsWindowStartedAt: now,
                commandsInWindow: 0,
                eventsWindowStartedAt: now,
                eventsInWindow: 0,
                closeReason: null,
            }

            const created = yield* this.store.create(record)
            if (!created) {
                return yield* fail('CONFLICT', 'sessionId already exists')
            }
            this.metrics.increment('relay_sessions_created_total', {
                mode: input.mode,
            })
            return toCreateOutput(record, tunnelCredential, this.config)
        })
    }

    describe(
        sessionId: string
    ): Effect.Effect<RelayDescribeResult, RelayOrpcError> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.loadActive(sessionId)
            const now = Date.now()
            const ticket = mintBrowserTicket()
            const updated =
                (yield* this.store.update(sessionId, {
                    // One browser lease. A reload or a new tab rotates the
                    // ticket; the cookie is a routing handle, never the E2E key.
                    browserCookieHash: hashSecret(
                        this.config.credentialPepper,
                        ticket
                    ),
                    browserConnectedAt: now,
                    lastFrameAt: now,
                })) ?? record
            return {
                view: toDescribeView(updated),
                cookie: browserCookie(
                    this.config.cookieName,
                    ticket,
                    Math.max(0, Math.floor((updated.expiresAt - now) / 1_000))
                ),
            }
        })
    }

    hello(
        input: RelayHelloInput,
        request: RelayHttpRequest
    ): Effect.Effect<RelayAccepted, RelayOrpcError> {
        return this.forwardPairing(input.sessionId, request, (entry) =>
            entry.client.pairing.hello(input)
        )
    }

    code(
        input: RelayCodeInput,
        request: RelayHttpRequest
    ): Effect.Effect<RelayAccepted, RelayOrpcError> {
        return this.forwardPairing(input.sessionId, request, (entry) =>
            entry.client.pairing.code(input)
        )
    }

    status(
        sessionId: string,
        request: RelayHttpRequest
    ): Effect.Effect<RelayStatusOutput, RelayOrpcError> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.store.get(sessionId)
            if (record === null) {
                return yield* fail('NOT_FOUND', 'Unknown session')
            }
            yield* this.requireBrowser(record, request)
            return {
                sessionId,
                state: effectiveState(record),
                expiresAt: record.expiresAt,
            }
        })
    }

    command(
        envelope: RelayEventEnvelope,
        request: RelayHttpRequest
    ): Effect.Effect<RelayAccepted, RelayOrpcError> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.loadActive(envelope.sessionId)
            yield* this.requireBrowser(record, request)

            const now = Date.now()
            if (envelope.expiresAt < now - this.config.envelopeClockSkewMs) {
                return yield* fail('BAD_REQUEST', 'The envelope has expired')
            }
            if (envelope.expiresAt > now + this.config.envelopeMaxFutureMs) {
                return yield* fail(
                    'BAD_REQUEST',
                    'The envelope expiry is too far in the future'
                )
            }
            if (
                Buffer.byteLength(envelope.ciphertext, 'utf8') >
                this.config.envelopeMaxBytes
            ) {
                return yield* fail(
                    'PAYLOAD_TOO_LARGE',
                    'The envelope exceeds the relay size limit'
                )
            }

            const window = commandWindow(record, now, this.config)
            if (window.count >= this.config.commandsPerWindow) {
                return yield* fail(
                    'TOO_MANY_REQUESTS',
                    'Too many commands for this session'
                )
            }

            if (envelope.sequence <= record.lastCommandSequence) {
                this.metrics.increment('relay_commands_duplicate_total')
                return { accepted: true }
            }

            const entry = yield* this.registry.get(envelope.sessionId)
            if (entry === null) {
                return yield* fail(
                    'SERVICE_UNAVAILABLE',
                    'The CLI tunnel is not connected'
                )
            }

            const result = yield* tunnelCall(() =>
                entry.client.session.command(envelope)
            )

            yield* this.store.update(envelope.sessionId, {
                state: record.state === 'paired' ? 'active' : record.state,
                lastCommandSequence: envelope.sequence,
                lastFrameAt: now,
                idleExpiresAt: null,
                commandsInWindow: window.count + 1,
                commandsWindowStartedAt: window.startedAt,
            })
            this.metrics.increment('relay_commands_total', {
                kind: envelope.kind,
            })
            return { accepted: result.accepted }
        })
    }

    events(
        sessionId: string,
        afterSequence: number,
        request: RelayHttpRequest
    ): Effect.Effect<Stream.Stream<RelayEventEnvelope>, RelayOrpcError> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.loadActive(sessionId)
            yield* this.requireBrowser(record, request)
            const now = Date.now()
            yield* this.store.update(sessionId, {
                state: record.state === 'paired' ? 'active' : record.state,
                browserConnectedAt: now,
                lastFrameAt: now,
            })
            return yield* this.fanout.subscribe(sessionId, afterSequence)
        })
    }

    revoke(
        input: RelayRevokeInput,
        request: RelayHttpRequest
    ): Effect.Effect<RelayAccepted, RelayOrpcError> {
        return Effect.gen({ self: this }, function* () {
            const credential = readBearer(request.headers.authorization)
            if (credential === undefined) {
                return yield* fail(
                    'UNAUTHORIZED',
                    'The tunnel credential is required'
                )
            }
            const tunnelHash = hashSecret(
                this.config.credentialPepper,
                credential
            )
            const record = yield* this.store.get(input.sessionId)
            if (record === null) {
                return yield* fail('NOT_FOUND', 'Unknown session')
            }
            if (!hashesMatch(record.tunnelHash, tunnelHash)) {
                return yield* fail(
                    'UNAUTHORIZED',
                    'The tunnel credential is not valid'
                )
            }
            if (isTerminal(record.state)) return { accepted: true }

            const now = Date.now()
            yield* this.store.update(input.sessionId, {
                state: 'revoked',
                closeReason: 'revoked',
                terminalAt: now,
                lastFrameAt: now,
            })
            yield* this.registry.close(input.sessionId, 4006, 'session_revoked')
            yield* this.fanout.close(input.sessionId)
            this.metrics.increment('relay_sessions_revoked_total')
            return { accepted: true }
        })
    }

    attachCli(sessionId: string): Effect.Effect<RelaySessionRecord | null> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.store.get(sessionId)
            if (record === null) return null
            const now = Date.now()
            const updated = yield* this.store.update(sessionId, {
                state:
                    record.state === 'created' ? 'cli_connected' : record.state,
                cliConnectedAt: now,
                idleExpiresAt: null,
                lastFrameAt: now,
            })
            this.metrics.increment('relay_tunnel_connections_total')
            return updated
        })
    }

    detachCli(sessionId: string): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.store.get(sessionId)
            if (record === null || isTerminal(record.state)) return
            const now = Date.now()
            yield* this.store.update(sessionId, {
                cliConnectedAt: null,
                idleExpiresAt: now + this.config.cliGoneGraceMs,
                lastFrameAt: now,
            })
            this.metrics.increment('relay_tunnel_disconnects_total')
        })
    }

    recordEvent(envelope: RelayEventEnvelope): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.store.get(envelope.sessionId)
            if (record === null || isTerminal(record.state)) return

            yield* this.fanout.publish(envelope.sessionId, envelope)
            const now = Date.now()
            const patch: RelaySessionStorePatch = {
                lastEventSequence: Math.max(
                    record.lastEventSequence,
                    envelope.sequence
                ),
                lastFrameAt: now,
            }

            if (envelope.kind === 'session.paired') {
                patch.state = 'paired'
                patch.pairedAt = now
            } else if (envelope.kind === 'session.complete') {
                patch.state = 'completed'
                patch.completedAt = now
                patch.terminalAt = now
            } else if (envelope.kind === 'session.revoke') {
                patch.state = 'revoked'
                patch.terminalAt = now
                patch.closeReason = 'revoked'
            } else if (
                record.state === 'paired' ||
                record.state === 'claim_offered'
            ) {
                patch.state = 'active'
            }

            yield* this.store.update(envelope.sessionId, patch)
            this.metrics.increment('relay_events_total', {
                kind: envelope.kind,
            })
        })
    }

    reap(): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const records = yield* this.store.list()
            const now = Date.now()
            for (const record of records) {
                if (isTerminal(record.state)) {
                    if (
                        record.terminalAt !== null &&
                        now - record.terminalAt >= this.config.terminalGraceMs
                    ) {
                        yield* this.store.delete(record.id)
                        yield* this.fanout.close(record.id)
                    }
                    continue
                }
                const idleExpired =
                    record.idleExpiresAt !== null && now >= record.idleExpiresAt
                if (now >= record.expiresAt || idleExpired) {
                    yield* this.expire(
                        record.id,
                        idleExpired ? 'idle' : 'expired'
                    )
                }
            }
        })
    }

    private forwardPairing(
        sessionId: string,
        request: RelayHttpRequest,
        call: (entry: RelayTunnelEntry) => Promise<RelayAccepted>
    ): Effect.Effect<RelayAccepted, RelayOrpcError> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.loadActive(sessionId)
            yield* this.requireBrowser(record, request)

            const now = Date.now()
            if (
                record.handshakeLockedUntil !== null &&
                record.handshakeLockedUntil > now
            ) {
                return yield* fail(
                    'TOO_MANY_REQUESTS',
                    'Too many pairing attempts; try again later'
                )
            }

            const entry = yield* this.registry.get(sessionId)
            if (entry === null) {
                return yield* fail(
                    'SERVICE_UNAVAILABLE',
                    'The CLI tunnel is not connected'
                )
            }

            const result = yield* tunnelCall(() => call(entry))
            const attempts = result.accepted ? 0 : record.handshakeAttempts + 1
            const locked =
                attempts >= this.config.handshakeMaxAttempts
                    ? now + this.config.handshakeLockMs
                    : null
            yield* this.store.update(sessionId, {
                state: result.accepted ? 'claim_offered' : record.state,
                handshakeAttempts: attempts,
                handshakeLockedUntil: locked,
                lastFrameAt: now,
            })
            if (result.accepted) {
                this.metrics.increment('relay_pairing_accepted_total')
            } else {
                this.metrics.increment('relay_pairing_refused_total')
            }
            return result
        })
    }

    private loadActive(
        sessionId: string
    ): Effect.Effect<RelaySessionRecord, RelayOrpcError> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.store.get(sessionId)
            if (record === null) {
                return yield* fail('NOT_FOUND', 'Unknown session')
            }
            if (isTerminal(record.state)) {
                return yield* fail('NOT_FOUND', 'The session is no longer live')
            }
            const now = Date.now()
            if (
                now >= record.expiresAt ||
                (record.idleExpiresAt !== null && now >= record.idleExpiresAt)
            ) {
                yield* this.expire(
                    sessionId,
                    record.idleExpiresAt !== null && now >= record.idleExpiresAt
                        ? 'idle'
                        : 'expired'
                )
                return yield* fail('NOT_FOUND', 'The session has expired')
            }
            return record
        })
    }

    private requireBrowser(
        record: RelaySessionRecord,
        request: RelayHttpRequest
    ): Effect.Effect<void, RelayOrpcError> {
        return Effect.gen({ self: this }, function* () {
            if (record.browserCookieHash === null) {
                return yield* fail(
                    'UNAUTHORIZED',
                    'Open the session link before calling this procedure'
                )
            }
            const ticket = readCookie(
                request.headers.cookie,
                this.config.cookieName
            )
            if (ticket === undefined) {
                return yield* fail(
                    'UNAUTHORIZED',
                    'The browser routing cookie is missing'
                )
            }
            const hash = hashSecret(this.config.credentialPepper, ticket)
            if (!hashesMatch(hash, record.browserCookieHash)) {
                return yield* fail(
                    'UNAUTHORIZED',
                    'The browser routing cookie is not valid'
                )
            }
        })
    }

    private expire(
        sessionId: string,
        reason: 'idle' | 'expired'
    ): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const record = yield* this.store.get(sessionId)
            if (record === null || isTerminal(record.state)) return
            const now = Date.now()
            yield* this.store.update(sessionId, {
                state: 'expired',
                closeReason: reason,
                terminalAt: now,
                lastFrameAt: now,
            })
            yield* this.registry.close(
                sessionId,
                4001,
                reason === 'idle' ? 'session_idle' : 'session_expired'
            )
            yield* this.fanout.close(sessionId)
            this.metrics.increment('relay_sessions_expired_total', {
                reason,
            })
        })
    }
}

export class SessionService extends Context.Service<
    SessionService,
    SessionServiceShape
>()('relay/SessionService') {
    static readonly live = SessionServiceImpl
}

function toDescribeView(record: RelaySessionRecord): RelayDescribeOutput {
    return {
        sessionId: record.id,
        uiVersion: record.uiVersion,
        protocolVersion: record.protocolVersion,
        deploymentVersion: record.deploymentVersion,
        cliPublicKey: record.cliPublicKey,
        cliNonce: record.cliNonce,
        keyMac: record.keyMac,
        expiresAt: record.expiresAt,
    }
}

function toCreateOutput(
    record: RelaySessionRecord,
    tunnelCredential: string,
    config: RelayConfigShape
): RelayCreateSessionOutput {
    const base = config.publicUrl.replace(/^http/, 'ws')
    return {
        sessionId: record.id,
        browserUrl: config.uiUrlTemplate.replaceAll(
            '{sessionId}',
            encodeURIComponent(record.id)
        ),
        tunnelUrl: `${base}${config.tunnelPath}?sessionId=${encodeURIComponent(record.id)}`,
        tunnelCredential,
        expiresAt: record.expiresAt,
    }
}

function effectiveState(
    record: RelaySessionRecord
): RelaySessionRecord['state'] {
    if (isTerminal(record.state)) return record.state
    const now = Date.now()
    if (
        now >= record.expiresAt ||
        (record.idleExpiresAt !== null && now >= record.idleExpiresAt)
    ) {
        return 'expired'
    }
    return record.state
}

function isTerminal(state: RelaySessionRecord['state']): boolean {
    return state === 'completed' || state === 'revoked' || state === 'expired'
}

function commandWindow(
    record: RelaySessionRecord,
    now: number,
    config: Pick<RelayConfigShape, 'commandsWindowMs'>
): { readonly startedAt: number; readonly count: number } {
    if (now - record.commandsWindowStartedAt >= config.commandsWindowMs) {
        return { startedAt: now, count: 0 }
    }
    return {
        startedAt: record.commandsWindowStartedAt,
        count: record.commandsInWindow,
    }
}

function tunnelCall<A>(
    call: () => Promise<A>
): Effect.Effect<A, RelayOrpcError> {
    return Effect.tryPromise({
        try: call,
        catch: () =>
            new ORPCError('BAD_GATEWAY', {
                message: 'The CLI tunnel did not answer',
            }),
    })
}

function fail(
    code:
        | 'BAD_REQUEST'
        | 'UNAUTHORIZED'
        | 'FORBIDDEN'
        | 'NOT_FOUND'
        | 'CONFLICT'
        | 'PRECONDITION_FAILED'
        | 'PAYLOAD_TOO_LARGE'
        | 'TOO_MANY_REQUESTS'
        | 'SERVICE_UNAVAILABLE'
        | 'BAD_GATEWAY',
    message: string
): Effect.Effect<never, RelayOrpcError> {
    return Effect.fail(new ORPCError(code, { message }))
}
