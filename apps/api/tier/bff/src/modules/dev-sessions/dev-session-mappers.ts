import {
    DevSessionNotFoundError,
    DevSessionRefusedError,
    isDevSessionNotFoundCode,
} from './dev-sessions.errors'
import {
    DEV_SESSION_REFUSAL_CODES,
    type DevSessionHistoryCommandView,
    type DevSessionHistoryEventView,
    type DevSessionHistoryResult,
    type DevSessionRefusalCode,
    type DevSessionState,
    type DevSessionView,
    type ServiceEnvironmentCapabilityView,
} from './dev-sessions.types'

/**
 * Defensive mappers for runtime dev-session payloads.
 *
 * Every mapper WHITELISTS fields: anything the runtime sends beyond the
 * public view — above all a leaked `token` or `tokenHash` — is dropped here
 * and can never reach a screen, a log, or a later procedure. The start
 * response is the single place a plaintext token is read, and it is read
 * only from the explicit `token` field of that response.
 */

type RawRecord = Record<string, unknown>

function asRecord(value: unknown): RawRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as RawRecord)
        : {}
}

function str(value: unknown): string {
    if (typeof value === 'string') return value
    if (value instanceof Date) return value.toISOString()
    return ''
}

function strOrNull(value: unknown): string | null {
    if (typeof value === 'string') return value
    if (value instanceof Date) return value.toISOString()
    return null
}

function bool(value: unknown): boolean {
    return value === true
}

const SESSION_STATES: readonly DevSessionState[] = [
    'requested',
    'provisioning',
    'running',
    'degraded',
    'stopping',
    'stopped',
    'expired',
    'failed',
]

function sessionState(value: unknown): DevSessionState {
    return typeof value === 'string' &&
        (SESSION_STATES as readonly string[]).includes(value)
        ? (value as DevSessionState)
        : 'failed'
}

/** Whitelist-map a raw runtime session to the public view (token/hash stripped). */
export function toDevSessionView(raw: unknown): DevSessionView {
    const record = asRecord(raw)
    const logTail = Array.isArray(record.logTail)
        ? record.logTail.filter(
              (line): line is string => typeof line === 'string'
          )
        : []
    return {
        id: str(record.id),
        serviceId: str(record.serviceId),
        projectId: strOrNull(record.projectId),
        environment: 'development',
        environmentSuffix: str(record.environmentSuffix),
        imageTag: str(record.imageTag),
        workloadRef: strOrNull(record.workloadRef),
        state: sessionState(record.state),
        subjectUserId: str(record.subjectUserId),
        tokenId: str(record.tokenId),
        tokenExpiresAt: str(record.tokenExpiresAt),
        startedAt: str(record.startedAt),
        lastHeartbeatAt: str(record.lastHeartbeatAt),
        expiresAt: str(record.expiresAt),
        stoppedAt: strOrNull(record.stoppedAt),
        stopReason: strOrNull(record.stopReason),
        createdAt: str(record.createdAt),
        updatedAt: str(record.updatedAt),
        logTail,
    }
}

const CAPABILITY_KINDS: readonly string[] = [
    'production',
    'preview',
    'development',
    'custom',
]

/** Whitelist-map a raw capability row (unknown kinds clamp to `custom`). */
export function toCapabilityView(
    raw: unknown
): ServiceEnvironmentCapabilityView {
    const record = asRecord(raw)
    const kind = str(record.kind)
    return {
        serviceId: str(record.serviceId),
        environment: str(record.environment),
        kind: CAPABILITY_KINDS.includes(kind)
            ? (kind as ServiceEnvironmentCapabilityView['kind'])
            : 'custom',
        enabled: bool(record.enabled),
        allowDeployment: bool(record.allowDeployment),
        allowPreview: bool(record.allowPreview),
        allowDevSession: bool(record.allowDevSession),
        enabledBy: strOrNull(record.enabledBy),
        enabledAt: strOrNull(record.enabledAt),
        updatedBy: str(record.updatedBy),
        updatedAt: str(record.updatedAt),
    }
}

function findRefusalCode(
    value: unknown,
    depth: number
): DevSessionRefusalCode | null {
    if (depth > 3 || typeof value !== 'object' || value === null) return null
    const record = value as RawRecord
    for (const candidate of [
        record.code,
        record._tag,
        asRecord(record.data).code,
        asRecord(record.cause).code,
    ]) {
        if (
            typeof candidate === 'string' &&
            (DEV_SESSION_REFUSAL_CODES as readonly string[]).includes(candidate)
        ) {
            return candidate as DevSessionRefusalCode
        }
    }
    const texts = [
        record.message,
        record.reason,
        asRecord(record.data).reason,
        asRecord(record.data).message,
    ].filter((text): text is string => typeof text === 'string')
    for (const text of texts) {
        for (const code of DEV_SESSION_REFUSAL_CODES) {
            if (text.includes(code)) return code
        }
    }
    return (
        findRefusalCode(record.data, depth + 1) ??
        findRefusalCode(record.cause, depth + 1)
    )
}

function findRefusalReason(value: unknown): string {
    if (typeof value !== 'object' || value === null) return ''
    const record = value as RawRecord
    const data = asRecord(record.data)
    for (const candidate of [record.reason, data.reason, record.message]) {
        if (typeof candidate === 'string' && candidate.trim() !== '') {
            return candidate
        }
    }
    if (value instanceof Error && value.message.trim() !== '') {
        return value.message
    }
    return findRefusalReason(record.cause)
}

/**
 * Map a runtime failure to a BFF dev-session refusal, preserving code+reason.
 * Returns `null` when the failure carries no known dev-session code — the
 * caller then fails with the original error instead of inventing a code.
 */
const SENSITIVE_METADATA_KEY = /token|secret|password|passwd|hash/i

function safeMetadata(value: unknown): Record<string, unknown> | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return null
    }
    const entries = Object.entries(value as RawRecord).filter(
        ([key]) => !SENSITIVE_METADATA_KEY.test(key)
    )
    return entries.length === 0 ? null : Object.fromEntries(entries)
}

/** Whitelist-map one raw dev-session history event (token material dropped). */
export function toDevSessionHistoryEvent(
    raw: unknown
): DevSessionHistoryEventView {
    const record = asRecord(raw)
    return {
        id: str(record.id),
        sessionId: str(record.sessionId),
        eventType: str(record.eventType),
        actor: str(record.actor),
        reason: strOrNull(record.reason),
        at: str(record.at),
        metadata: safeMetadata(record.metadata),
    }
}

export function toDevSessionHistoryCommand(
    raw: unknown
): DevSessionHistoryCommandView {
    const record = asRecord(raw)
    return {
        id: str(record.id),
        sessionId: str(record.sessionId),
        command: strOrNull(record.command),
        exitCode:
            typeof record.exitCode === 'number' &&
            Number.isInteger(record.exitCode)
                ? record.exitCode
                : null,
        at: str(record.at),
    }
}

/** Whitelist-map a raw dev-session history response. */
export function toDevSessionHistory(raw: unknown): DevSessionHistoryResult {
    const record = asRecord(raw)
    const events = Array.isArray(record.events)
        ? record.events.map(toDevSessionHistoryEvent)
        : []
    const commands = Array.isArray(record.commands)
        ? record.commands.map(toDevSessionHistoryCommand)
        : []
    return {
        session: toDevSessionView(record.session),
        events,
        commands,
    }
}

export function toDevSessionRefusal(
    error: unknown
): DevSessionRefusedError | DevSessionNotFoundError | null {
    const code = findRefusalCode(error, 0)
    if (code === null) return null
    const reason =
        findRefusalReason(error) ||
        'The runtime refused this dev-session request.'
    return isDevSessionNotFoundCode(code)
        ? new DevSessionNotFoundError({ code, reason })
        : new DevSessionRefusedError({ code, reason })
}
