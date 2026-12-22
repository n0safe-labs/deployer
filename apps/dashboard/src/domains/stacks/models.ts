/**
 * Pure compose stack UI helpers: status tones, action gating, legal
 * transitions, bounded logs, hash/path validation, refusal copy and operation
 * formatting. Framework-free so every rule is pinned by model.spec.ts.
 */

export type StackStatus =
    'stopped' | 'deploying' | 'running' | 'degraded' | 'failed' | 'removing'

export type StackAction = 'update' | 'up' | 'down' | 'redeploy' | 'gitSync'

export type StackCapability = {
    readonly status: StackStatus
    readonly sourceKind?: 'paste' | 'git' | 'adopted'
    readonly sourceProvider?: string | null
    readonly hasActiveOperation?: boolean
}

export type StackActionResult = {
    readonly action: StackAction
    readonly allowed: boolean
    readonly reason: string | null
    readonly destructive: boolean
}

export const MAX_COMPOSE_BYTES = 1_000_000
export const MAX_LOG_TAIL = 1_000
export const DEFAULT_LOG_TAIL = 200
export const MAX_LOG_LINE_CHARS = 2_000

export type StackStatusTone = 'neutral' | 'info' | 'success' | 'warn' | 'danger'

export const STACK_STATUS_TONES: Readonly<
    Record<StackStatus, StackStatusTone>
> = {
    stopped: 'neutral',
    deploying: 'info',
    running: 'success',
    degraded: 'warn',
    failed: 'danger',
    removing: 'warn',
}

export function stackStatusTone(status: StackStatus): StackStatusTone {
    return STACK_STATUS_TONES[status] ?? 'neutral'
}

export function isActiveStackStatus(status: StackStatus): boolean {
    return status === 'deploying' || status === 'removing'
}

export function isValidComposePath(value: string): boolean {
    const trimmed = value.trim()
    if (trimmed === '' || trimmed.length > 255) return false
    if (trimmed.startsWith('/') || trimmed.includes('\\')) return false
    const segments = trimmed.split('/')
    return segments.every(
        (segment) =>
            segment !== '' &&
            segment !== '.' &&
            segment !== '..' &&
            /^[A-Za-z0-9._-]+$/.test(segment)
    )
}

export function validateComposePath(value: string): string | null {
    return isValidComposePath(value)
        ? null
        : 'Compose path must be a relative path without . or .. segments'
}

export function byteLengthOf(text: string): number {
    return new TextEncoder().encode(text).byteLength
}

export function validateComposeContent(content: string): string | null {
    if (content.trim() === '') return 'Compose content is required'
    if (byteLengthOf(content) > MAX_COMPOSE_BYTES) {
        return `Compose content is ${String(byteLengthOf(content))} bytes, above the ${String(MAX_COMPOSE_BYTES)} byte limit`
    }
    return null
}

export function isValidSha256Hex(value: string): boolean {
    return /^[0-9a-f]{64}$/.test(value)
}

export function shortHash(value: string | null | undefined): string | null {
    if (value === null || value === undefined || value === '') return null
    if (!isValidSha256Hex(value)) return value.slice(0, 12)
    return value.slice(0, 12)
}

export function hashMatches(content: string, expectedHash: string): boolean {
    return expectedHash.trim() === '' ? true : isValidSha256Hex(expectedHash)
}

/**
 * Legal transitions, mirroring the runtime pure rules. `update`, `up` and
 * `down` while a stack is stopped/running/degraded/failed are explicit actions;
 * an active operation or a removing stack gates every mutation.
 */
export function legalActions(
    stack: StackCapability
): readonly StackActionResult[] {
    if (
        stack.hasActiveOperation === true ||
        isActiveStackStatus(stack.status)
    ) {
        const reason =
            stack.status === 'removing'
                ? 'Stack removal is in progress; wait for it to finish'
                : 'An operation is already running on this stack'
        return [
            { action: 'update', allowed: false, reason, destructive: false },
            { action: 'up', allowed: false, reason, destructive: false },
            { action: 'down', allowed: false, reason, destructive: true },
            { action: 'redeploy', allowed: false, reason, destructive: true },
            {
                action: 'gitSync',
                allowed: false,
                reason,
                destructive: false,
            },
        ]
    }
    const gitReason =
        stack.sourceKind === 'git' &&
        stack.sourceProvider !== null &&
        stack.sourceProvider !== undefined
            ? null
            : 'Git sync needs a git source provider; paste or edit the compose file manually'
    return [
        {
            action: 'update',
            allowed: true,
            reason: null,
            destructive: false,
        },
        {
            action: 'up',
            allowed: true,
            reason: null,
            destructive: false,
        },
        {
            action: 'down',
            allowed: true,
            reason: null,
            destructive: true,
        },
        {
            action: 'redeploy',
            allowed: true,
            reason: null,
            destructive: true,
        },
        {
            action: 'gitSync',
            allowed: gitReason === null,
            reason: gitReason,
            destructive: false,
        },
    ]
}

export function actionGate(
    stack: StackCapability,
    action: StackAction
): StackActionResult {
    return (
        legalActions(stack).find((entry) => entry.action === action) ?? {
            action,
            allowed: false,
            reason: 'Unknown stack action',
            destructive: false,
        }
    )
}

export function clampLogTail(tail: number): number {
    if (!Number.isFinite(tail)) return DEFAULT_LOG_TAIL
    return Math.max(1, Math.min(MAX_LOG_TAIL, Math.trunc(tail)))
}

export function boundLogLines(
    lines: readonly { readonly line: string }[],
    tail: number
): {
    readonly lines: readonly string[]
    readonly truncated: boolean
    readonly tail: number
} {
    const limit = clampLogTail(tail)
    const redacted = lines.map((entry) =>
        entry.line
            .replace(
                /\b(PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|APIKEY)=([^\s"']+)/gi,
                '$1=[redacted]'
            )
            .slice(0, MAX_LOG_LINE_CHARS)
    )
    const truncated = redacted.length > limit
    return {
        lines: truncated ? redacted.slice(-limit) : redacted,
        truncated,
        tail: limit,
    }
}

// ─── Refusal / error copy ──────────────────────────────────────────────────

export type StackErrorView = {
    readonly code: string
    readonly title: string
    readonly message: string
    readonly manualPath: string | null
    readonly operationId: string | null
    readonly succeeded: readonly string[]
    readonly failed: readonly string[]
}

type ErrorLike = {
    readonly code?: string
    readonly message?: string
    readonly data?: Record<string, unknown>
}

function textField(data: Record<string, unknown>, key: string): string | null {
    const value = data[key]
    return typeof value === 'string' && value !== '' ? value : null
}

function listField(data: Record<string, unknown>, key: string): string[] {
    const value = data[key]
    if (!Array.isArray(value)) return []
    return value
        .map((entry) => {
            if (typeof entry === 'string') return entry
            if (typeof entry === 'object' && entry !== null) {
                const service = (entry as { service?: unknown }).service
                const error = (entry as { error?: unknown }).error
                if (typeof service === 'string') {
                    return typeof error === 'string' && error !== ''
                        ? `${service}: ${error}`
                        : service
                }
            }
            return null
        })
        .filter((entry): entry is string => entry !== null)
}

export function describeStackError(error: unknown): StackErrorView {
    const source = (
        typeof error === 'object' && error !== null ? error : {}
    ) as ErrorLike
    const data =
        typeof source.data === 'object' && source.data !== null
            ? source.data
            : {}
    const rawCode = textField(data, 'code') ?? source.code ?? 'error'
    const message =
        textField(data, 'message') ??
        (typeof source.message === 'string' ? source.message : 'Request failed')
    const manualPath = textField(data, 'manualPath')
    const operationId = textField(data, 'operationId')
    const succeeded = listField(data, 'succeeded')
    const failed = listField(data, 'failed')
    switch (rawCode) {
        case 'compose_runtime_unavailable':
            return {
                code: rawCode,
                title: 'Compose runtime unavailable',
                message: textField(data, 'dependency')
                    ? `Dependency missing: ${textField(data, 'dependency') ?? ''}. ${message}`
                    : message,
                manualPath,
                operationId,
                succeeded,
                failed,
            }
        case 'compose_stack_partial_failure':
            return {
                code: rawCode,
                title:
                    failed.length > 0
                        ? 'Compose stack operation partially failed'
                        : 'Compose stack operation failed',
                message,
                manualPath,
                operationId,
                succeeded,
                failed,
            }
        case 'compose_stack_ownership_conflict':
            return {
                code: rawCode,
                title: 'Ownership conflict',
                message: textField(data, 'resource')
                    ? `${textField(data, 'resource') ?? ''} is owned by ${textField(data, 'owner') ?? 'another owner'}. ${message}`
                    : message,
                manualPath,
                operationId,
                succeeded,
                failed,
            }
        case 'compose_stack_git_sync_unsupported':
            return {
                code: rawCode,
                title: 'Git sync unsupported',
                message: textField(data, 'provider')
                    ? `Provider '${textField(data, 'provider') ?? ''}' cannot sync compose stacks. ${message}`
                    : message,
                manualPath,
                operationId,
                succeeded,
                failed,
            }
        case 'compose_stack_idempotency_conflict':
            return {
                code: rawCode,
                title: 'Idempotency key conflict',
                message,
                manualPath,
                operationId,
                succeeded,
                failed,
            }
        default:
            return {
                code: rawCode,
                title: 'Request failed',
                message,
                manualPath,
                operationId,
                succeeded,
                failed,
            }
    }
}

// ─── Operations / formatting ────────────────────────────────────────────────

export type OperationView = {
    readonly id: string
    readonly action: string
    readonly status: string
    readonly actor: string
    readonly startedAt: string
    readonly finishedAt: string | null
    readonly serviceSummary: string
    readonly error: string | null
}

export function formatOperation(operation: {
    readonly id: string
    readonly action: string
    readonly status: string
    readonly actorLabel: string
    readonly startedAt: string
    readonly finishedAt: string | null
    readonly errorMessage: string | null
    readonly serviceResults: Readonly<
        Record<
            string,
            { readonly status: string; readonly error?: string | null }
        >
    >
}): OperationView {
    const entries = Object.entries(operation.serviceResults)
    const succeeded = entries.filter(
        ([, result]) => result.status === 'succeeded'
    ).length
    const failed = entries.filter(
        ([, result]) => result.status === 'failed'
    ).length
    const summary =
        entries.length === 0
            ? 'No service results'
            : `${String(succeeded)} succeeded, ${String(failed)} failed of ${String(entries.length)} service(s)`
    return {
        id: operation.id,
        action: operation.action,
        status: operation.status,
        actor: operation.actorLabel,
        startedAt: operation.startedAt,
        finishedAt: operation.finishedAt,
        serviceSummary: summary,
        error: operation.errorMessage,
    }
}

export function formatTimestamp(value: string | null | undefined): string {
    if (value === null || value === undefined || value === '') return '—'
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : date.toISOString()
}
