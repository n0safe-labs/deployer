import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { domainError } from '@n0safe-labs/effect-core'

/** Version prefix hashed into every exec session event, so a field-order change is an explicit migration. */
export const EXEC_SESSION_EVENT_HASH_VERSION = 'exec-session-event/v1'

/** Version prefix hashed into every command digest. */
export const EXEC_SESSION_COMMAND_HASH_VERSION = 'exec-command/v1'

/** The previous-hash of the first event in a session chain. */
export const EXEC_SESSION_GENESIS_HASH = '0'.repeat(64)

export const EXEC_SESSION_PAYLOAD_MAX_LENGTH = 16_384
export const EXEC_SESSION_TRUNCATED_MARKER = '[TRUNCATED]'
export const EXEC_SESSION_REDACTED_MARKER = '[REDACTED]'

export const EXEC_SESSION_MAX_COMMAND_ARGS = 256
export const EXEC_SESSION_MAX_ARG_LENGTH = 4096
export const EXEC_SESSION_MAX_REASON_LENGTH = 512

/** The platform-secret HMAC context worker B uses to mint exec elevation grants. */
export const EXEC_ELEVATION_CONTEXT = 'deployer:exec-elevation:v1'
export const EXEC_ELEVATION_MAX_LIFETIME_MS = 3_600_000
export const EXEC_ELEVATION_CLOCK_SKEW_MS = 30_000
export const EXEC_SESSION_REQUIRED_PERMISSION = 'container:exec'

/** Default cap on a session's own lifetime, independent of the grant's expiry. */
export const EXEC_SESSION_DEFAULT_MAX_MS = 15 * 60_000

export type ExecSessionState = 'active' | 'ended' | 'killed' | 'expired'

export type ExecSessionEventKind =
    'command' | 'output' | 'exit' | 'error' | 'kill' | 'system'

export const EXEC_SESSION_STATES: readonly ExecSessionState[] = [
    'active',
    'ended',
    'killed',
    'expired',
]

export const EXEC_SESSION_EVENT_KINDS: readonly ExecSessionEventKind[] = [
    'command',
    'output',
    'exit',
    'error',
    'kill',
    'system',
]

export type ExecSessionEventRecord = {
    readonly sessionId: string
    readonly seq: number
    readonly at: number
    readonly kind: ExecSessionEventKind
    readonly payload: string
    readonly payloadHash: string
    readonly prevHash: string
    readonly hash: string
}

export type ExecSessionBrokenReason =
    'seq-gap' | 'prev-link' | 'payload-hash' | 'hash-mismatch' | 'head-mismatch'

export type ExecSessionVerification = {
    readonly ok: boolean
    readonly checked: number
    readonly headHash: string
    readonly firstBroken?: {
        readonly seq: number
        readonly reason: ExecSessionBrokenReason
    }
}

export type ExecElevationGrant = {
    readonly kind: 'exec_elevation'
    readonly elevationId: string
    readonly grantId: string
    readonly actorId: string
    readonly organizationId: string
    readonly permissions: readonly string[]
    readonly nodeId: string | null
    readonly issuedAt: number
    readonly expiresAt: number
    readonly nonce: string
}

export type ExecElevationFailureReason =
    | 'malformed'
    | 'bad_signature'
    | 'invalid_shape'
    | 'invalid_lifetime'
    | 'not_yet_valid'
    | 'expired'
    | 'wrong_node'
    | 'wrong_permission'

export type ExecElevationVerification =
    | { readonly ok: true; readonly payload: ExecElevationGrant }
    | { readonly ok: false; readonly reason: ExecElevationFailureReason }

export type VerifyElevationGrantOptions = {
    readonly now: number
    readonly nodeId?: string | null
    readonly requiredPermission?: string
    readonly clockSkewMs?: number
}

const sha256 = (value: string): string =>
    createHash('sha256').update(value, 'utf8').digest('hex')

/** SHA-256 lowercase hex of the exact stored (already redacted) payload text. */
export function execSessionPayloadDigest(payload: string): string {
    return sha256(payload)
}

/**
 * Canonical event hash: SHA-256 over a versioned positional JSON array.
 * `hash` itself is excluded; `seq`, `payloadHash` and `prevHash` are included
 * so editing, reordering or dropping a row breaks the chain.
 */
export function execSessionEventHash(input: {
    readonly sessionId: string
    readonly seq: number
    readonly at: number
    readonly kind: ExecSessionEventKind
    readonly payloadHash: string
    readonly prevHash: string
}): string {
    return sha256(
        JSON.stringify([
            EXEC_SESSION_EVENT_HASH_VERSION,
            input.sessionId,
            input.seq,
            input.at,
            input.kind,
            input.payloadHash,
            input.prevHash,
        ])
    )
}

/** Digest of the argv as supplied, used for audit correlation without storing secrets. */
export function execCommandDigest(command: readonly string[]): string {
    return sha256(JSON.stringify([EXEC_SESSION_COMMAND_HASH_VERSION, command]))
}

/**
 * Walks one session's ordered events, reporting the first break: a seq gap,
 * a broken prev link, a payload-hash mismatch, an event-hash mismatch, or a
 * stored head/count that disagrees with the chain. Empty chains are valid only
 * at genesis with count 0.
 */
export function verifyExecSessionChain(input: {
    readonly sessionId: string
    readonly events: readonly ExecSessionEventRecord[]
    readonly eventCount: number
    readonly headHash: string
}): ExecSessionVerification {
    const ordered = [...input.events].sort(
        (left, right) => left.seq - right.seq
    )
    let checked = 0
    let expectedSeq = 1
    let expectedPrev = EXEC_SESSION_GENESIS_HASH
    let firstBroken:
        | { readonly seq: number; readonly reason: ExecSessionBrokenReason }
        | undefined

    for (const event of ordered) {
        checked += 1
        if (event.seq !== expectedSeq) {
            firstBroken = { seq: event.seq, reason: 'seq-gap' }
            break
        }
        if (event.sessionId !== input.sessionId) {
            firstBroken = { seq: event.seq, reason: 'hash-mismatch' }
            break
        }
        if (event.prevHash !== expectedPrev) {
            firstBroken = { seq: event.seq, reason: 'prev-link' }
            break
        }
        if (execSessionPayloadDigest(event.payload) !== event.payloadHash) {
            firstBroken = { seq: event.seq, reason: 'payload-hash' }
            break
        }
        const computed = execSessionEventHash({
            sessionId: event.sessionId,
            seq: event.seq,
            at: event.at,
            kind: event.kind,
            payloadHash: event.payloadHash,
            prevHash: event.prevHash,
        })
        if (computed !== event.hash) {
            firstBroken = { seq: event.seq, reason: 'hash-mismatch' }
            break
        }
        expectedSeq = event.seq + 1
        expectedPrev = event.hash
    }

    const headHash = ordered.at(-1)?.hash ?? EXEC_SESSION_GENESIS_HASH
    if (
        firstBroken === undefined &&
        (input.eventCount !== ordered.length || input.headHash !== headHash)
    ) {
        firstBroken = {
            seq: ordered.at(-1)?.seq ?? 0,
            reason: 'head-mismatch',
        }
    }

    return {
        ok: firstBroken === undefined,
        checked,
        headHash,
        ...(firstBroken === undefined ? {} : { firstBroken }),
    }
}

const PRIVATE_KEY_BLOCK =
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi
const PRIVATE_KEY_UNTERMINATED =
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*/gi
const URL_CREDENTIALS = /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s@]+)@/g
const AUTH_SCHEME_CREDENTIALS = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi
const SECRET_ASSIGNMENT =
    /(\b["']?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|private[_-]?key|secret[_-]?key)["']?\s*[:=]\s*)((?:"[^"]*"|'[^']*'|[^\s,;&]+))/gi

const SENSITIVE_KEY_EXACT = new Set(['pwd'])
const SENSITIVE_KEY_PARTS = [
    'password',
    'passwd',
    'secret',
    'token',
    'apikey',
    'authorization',
    'cookie',
    'privatekey',
    'credential',
]

function isSensitiveKey(key: string): boolean {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '')
    return (
        SENSITIVE_KEY_EXACT.has(normalized) ||
        SENSITIVE_KEY_PARTS.some((part) => normalized.includes(part))
    )
}

function truncateString(value: string): string {
    if (value.length <= EXEC_SESSION_PAYLOAD_MAX_LENGTH) return value
    const budget = Math.max(
        0,
        EXEC_SESSION_PAYLOAD_MAX_LENGTH - EXEC_SESSION_TRUNCATED_MARKER.length
    )
    return `${value.slice(0, budget)}${EXEC_SESSION_TRUNCATED_MARKER}`
}

/** Masks secrets inside one string and caps its length, never returning an empty markerless result. */
export function redactExecString(value: string): string {
    if (value.length === 0) return value
    let out = value
        .replace(PRIVATE_KEY_BLOCK, '[REDACTED PRIVATE KEY]')
        .replace(PRIVATE_KEY_UNTERMINATED, '[REDACTED PRIVATE KEY]')
        .replace(URL_CREDENTIALS, '$1[REDACTED]@')
        .replace(AUTH_SCHEME_CREDENTIALS, '$1 [REDACTED]')
        .replace(
            SECRET_ASSIGNMENT,
            (
                _match: string,
                prefix: string,
                rawValue: string,
                ...rest: unknown[]
            ): string => {
                void rest
                const quote = rawValue.startsWith('"')
                    ? '"'
                    : rawValue.startsWith("'")
                      ? "'"
                      : ''
                return `${prefix}${quote}${EXEC_SESSION_REDACTED_MARKER}${quote}`
            }
        )
    if (out.length === 0) out = EXEC_SESSION_REDACTED_MARKER
    return truncateString(out)
}

function redactValue(
    value: unknown,
    seen: WeakSet<object>,
    depth: number
): unknown {
    if (typeof value === 'string') return redactExecString(value)
    if (value === null || typeof value !== 'object') return value
    if (depth > 32) return EXEC_SESSION_TRUNCATED_MARKER
    if (seen.has(value)) return '[CIRCULAR]'
    seen.add(value)
    try {
        if (Array.isArray(value)) {
            return value.map((entry) => redactValue(entry, seen, depth + 1))
        }
        const out: Record<string, unknown> = {}
        for (const [key, entry] of Object.entries(
            value as Record<string, unknown>
        )) {
            out[key] = isSensitiveKey(key)
                ? EXEC_SESSION_REDACTED_MARKER
                : redactValue(entry, seen, depth + 1)
        }
        return out
    } finally {
        seen.delete(value)
    }
}

/**
 * Recursively redacts an event payload: sensitive object keys are replaced
 * wholesale, strings are masked (bearer/basic auth, key=value assignments,
 * private key blocks, URL credentials) and capped at 16 KiB with a marker.
 */
export function redactExecPayload(payload: unknown): unknown {
    return redactValue(payload, new WeakSet<object>(), 0)
}

const SENSITIVE_FLAG =
    /^--?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|private[_-]?key)(?:=|$)/i

/** Redacts command argv, including the value following a bare sensitive flag. */
export function redactExecCommand(
    command: readonly string[]
): readonly string[] {
    const out: string[] = []
    let redactNext = false
    for (const arg of command) {
        if (redactNext) {
            out.push(EXEC_SESSION_REDACTED_MARKER)
            redactNext = false
            continue
        }
        out.push(redactExecString(arg))
        if (SENSITIVE_FLAG.test(arg) && !arg.includes('=')) redactNext = true
    }
    return out
}

/** Returns a caller-safe validation reason, or null when the argv is acceptable. */
export function validateExecCommand(command: readonly string[]): string | null {
    if (!Array.isArray(command) || command.length === 0) {
        return 'command must contain at least one argument'
    }
    if (command.length > EXEC_SESSION_MAX_COMMAND_ARGS) {
        return `command exceeds ${String(EXEC_SESSION_MAX_COMMAND_ARGS)} arguments`
    }
    for (const arg of command) {
        if (typeof arg !== 'string') return 'command arguments must be strings'
        if (arg.length > EXEC_SESSION_MAX_ARG_LENGTH) {
            return `a command argument exceeds ${String(EXEC_SESSION_MAX_ARG_LENGTH)} characters`
        }
    }
    const first = command[0]
    if (typeof first !== 'string' || first.trim().length === 0) {
        return 'command[0] must be a non-empty program name'
    }
    return null
}

/** Caps a session at both the grant's expiry and the node's own maximum session lifetime. */
export function execSessionExpiresAt(input: {
    readonly now: number
    readonly elevationExpiresAt: number
    readonly maxSessionMs: number
}): number {
    const maxSessionMs =
        Number.isFinite(input.maxSessionMs) && input.maxSessionMs > 0
            ? Math.floor(input.maxSessionMs)
            : EXEC_SESSION_DEFAULT_MAX_MS
    return Math.min(input.elevationExpiresAt, input.now + maxSessionMs)
}

/** True when an active session has reached its expiry instant. */
export function isExecSessionExpired(
    session: { readonly state: ExecSessionState; readonly expiresAt: number },
    now: number
): boolean {
    return session.state === 'active' && now >= session.expiresAt
}

const ELEVATION_KEYS = [
    'kind',
    'elevationId',
    'grantId',
    'actorId',
    'organizationId',
    'permissions',
    'nodeId',
    'issuedAt',
    'expiresAt',
    'nonce',
] as const

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0
}

function isSafeNonNegativeInteger(value: unknown): value is number {
    return (
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    )
}

function parseElevationPayload(value: unknown): ExecElevationGrant | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return null
    }
    const record = value as Record<string, unknown>
    const keys = Object.keys(record)
    if (
        keys.length !== ELEVATION_KEYS.length ||
        !ELEVATION_KEYS.every((key) => key in record)
    ) {
        return null
    }
    if (record.kind !== 'exec_elevation') return null
    if (
        !isNonEmptyString(record.elevationId) ||
        !isNonEmptyString(record.grantId) ||
        !isNonEmptyString(record.actorId) ||
        !isNonEmptyString(record.organizationId) ||
        !isNonEmptyString(record.nonce)
    ) {
        return null
    }
    if (
        !Array.isArray(record.permissions) ||
        !record.permissions.every((entry): entry is string =>
            isNonEmptyString(entry)
        )
    ) {
        return null
    }
    if (record.nodeId !== null && !isNonEmptyString(record.nodeId)) return null
    if (
        !isSafeNonNegativeInteger(record.issuedAt) ||
        !isSafeNonNegativeInteger(record.expiresAt)
    ) {
        return null
    }
    return {
        kind: 'exec_elevation',
        elevationId: record.elevationId,
        grantId: record.grantId,
        actorId: record.actorId,
        organizationId: record.organizationId,
        permissions: record.permissions,
        nodeId: record.nodeId,
        issuedAt: record.issuedAt,
        expiresAt: record.expiresAt,
        nonce: record.nonce,
    }
}

/**
 * Detailed elevation-grant verification. Token format is
 * `<base64url(JSON payload)>.<base64url(HMAC-SHA256)>`, signed with a key
 * derived from the platform secret via the fixed context string. Any parse,
 * signature, shape, lifetime, node-binding or permission failure is returned
 * as a typed reason; the token is never trusted partially.
 */
export function verifyElevationGrantDetailed(
    token: unknown,
    platformSecret: unknown,
    options: VerifyElevationGrantOptions
): ExecElevationVerification {
    if (typeof token !== 'string' || token.length === 0) {
        return { ok: false, reason: 'malformed' }
    }
    const parts = token.split('.')
    if (parts.length !== 2) return { ok: false, reason: 'malformed' }
    const [payloadPart, signaturePart] = parts
    if (
        payloadPart === undefined ||
        signaturePart === undefined ||
        payloadPart.length === 0 ||
        signaturePart.length === 0 ||
        !BASE64URL_PATTERN.test(payloadPart) ||
        !BASE64URL_PATTERN.test(signaturePart)
    ) {
        return { ok: false, reason: 'malformed' }
    }
    if (typeof platformSecret !== 'string' || platformSecret.length === 0) {
        return { ok: false, reason: 'bad_signature' }
    }

    const signingKey = createHmac('sha256', platformSecret)
        .update(EXEC_ELEVATION_CONTEXT)
        .digest()
    const expectedSignature = createHmac('sha256', signingKey)
        .update(payloadPart)
        .digest('base64url')
    const provided = Buffer.from(signaturePart, 'utf8')
    const expected = Buffer.from(expectedSignature, 'utf8')
    if (
        provided.length !== expected.length ||
        !timingSafeEqual(provided, expected)
    ) {
        return { ok: false, reason: 'bad_signature' }
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(
            Buffer.from(payloadPart, 'base64url').toString('utf8')
        )
    } catch {
        return { ok: false, reason: 'invalid_shape' }
    }
    const payload = parseElevationPayload(parsed)
    if (payload === null) return { ok: false, reason: 'invalid_shape' }
    if (
        payload.expiresAt <= payload.issuedAt ||
        payload.expiresAt - payload.issuedAt > EXEC_ELEVATION_MAX_LIFETIME_MS
    ) {
        return { ok: false, reason: 'invalid_lifetime' }
    }
    if (
        payload.nodeId !== null &&
        options.nodeId !== undefined &&
        options.nodeId !== null &&
        payload.nodeId !== options.nodeId
    ) {
        return { ok: false, reason: 'wrong_node' }
    }
    const requiredPermission =
        options.requiredPermission ?? EXEC_SESSION_REQUIRED_PERMISSION
    if (!payload.permissions.includes(requiredPermission)) {
        return { ok: false, reason: 'wrong_permission' }
    }
    const skewMs = options.clockSkewMs ?? EXEC_ELEVATION_CLOCK_SKEW_MS
    const now = options.now
    if (!Number.isFinite(now)) return { ok: false, reason: 'invalid_shape' }
    if (now < payload.issuedAt - skewMs) {
        return { ok: false, reason: 'not_yet_valid' }
    }
    if (now >= payload.expiresAt) return { ok: false, reason: 'expired' }
    return { ok: true, payload }
}

/** Verifies an elevation grant and returns its payload, or null on any refusal. */
export function verifyElevationGrant(
    token: unknown,
    platformSecret: unknown,
    options: VerifyElevationGrantOptions
): ExecElevationGrant | null {
    const result = verifyElevationGrantDetailed(token, platformSecret, options)
    return result.ok ? result.payload : null
}

export class ExecKillSwitchEngaged extends domainError(
    'ExecKillSwitchEngaged',
    'conflict'
)<{ readonly reason: string | null }>() {
    override publicMessage() {
        return this.reason === null
            ? 'The exec kill switch is engaged'
            : `The exec kill switch is engaged: ${this.reason}`
    }
}

export class ExecElevationInvalid extends domainError(
    'ExecElevationInvalid',
    'unauthorized'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `The exec elevation grant is invalid (${this.reason})`
    }
}

export class ExecElevationExpired extends domainError(
    'ExecElevationExpired',
    'unauthorized'
)<{ readonly expiresAt: number | null }>() {
    override publicMessage() {
        return 'The exec elevation grant has expired'
    }
}

export class ExecElevationWrongPermission extends domainError(
    'ExecElevationWrongPermission',
    'forbidden'
)<{ readonly requiredPermission: string }>() {
    override publicMessage() {
        return `The exec elevation grant does not include ${this.requiredPermission}`
    }
}

export class ExecElevationWrongNode extends domainError(
    'ExecElevationWrongNode',
    'forbidden'
)<{ readonly nodeId: string | null; readonly expectedNodeId: string }>() {
    override publicMessage() {
        return this.nodeId === null
            ? 'The exec elevation grant is not bound to this node'
            : `The exec elevation grant is bound to node ${this.nodeId}, not ${this.expectedNodeId}`
    }
}

export class ExecSessionNotFound extends domainError(
    'ExecSessionNotFound',
    'not_found'
)<{ readonly sessionId: string }>() {
    override publicMessage() {
        return `No exec session '${this.sessionId}' exists on this node`
    }
}

export class ExecSessionForbidden extends domainError(
    'ExecSessionForbidden',
    'forbidden'
)<{ readonly sessionId: string; readonly reason: string }>() {
    override publicMessage() {
        return `Not allowed to access exec session '${this.sessionId}': ${this.reason}`
    }
}

export class ExecSessionTampered extends domainError(
    'ExecSessionTampered',
    'conflict'
)<{
    readonly sessionId: string
    readonly seq: number | null
    readonly reason: string
}>() {
    override publicMessage() {
        return this.seq === null
            ? `Exec session '${this.sessionId}' failed chain verification (${this.reason})`
            : `Exec session '${this.sessionId}' failed chain verification at seq ${String(this.seq)} (${this.reason})`
    }
}

export class ExecSessionExpired extends domainError(
    'ExecSessionExpired',
    'conflict'
)<{ readonly sessionId: string; readonly expiresAt: number }>() {
    override publicMessage() {
        return `Exec session '${this.sessionId}' has expired`
    }
}

export class ExecSessionAlreadyClosed extends domainError(
    'ExecSessionAlreadyClosed',
    'conflict'
)<{ readonly sessionId: string; readonly state: ExecSessionState }>() {
    override publicMessage() {
        return `Exec session '${this.sessionId}' is already ${this.state}`
    }
}

export class ExecPermissionDenied extends domainError(
    'ExecPermissionDenied',
    'forbidden'
)<{ readonly action: string; readonly actorId: string | null }>() {
    override publicMessage() {
        return `Permission denied for ${this.action}`
    }
}

export class ExecSessionInputInvalid extends domainError(
    'ExecSessionInputInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `The exec session input is invalid: ${this.reason}`
    }
}

export class ExecCommandInvalid extends domainError(
    'ExecCommandInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `The exec command is invalid: ${this.reason}`
    }
}

export class ExecSessionEventInvalid extends domainError(
    'ExecSessionEventInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `The exec session event is invalid: ${this.reason}`
    }
}

export class ExecSessionUnavailable extends domainError(
    'ExecSessionUnavailable',
    'dependency_missing'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `Exec sessions are unavailable (${this.reason})`
    }
}
