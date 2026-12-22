import { createHash } from 'node:crypto'

import type {
    ComposeStackOperationAction,
    ComposeStackServiceResult,
    ComposeStackStatus,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

/**
 * Pure compose stack lifecycle rules: transitions, active-op exclusion, stale
 * row versions, ownership classification and bounded log redaction/tailing.
 */

export type ComposeStackTransition =
    | {
          readonly ok: true
      }
    | {
          readonly ok: false
          readonly reason: string
      }

export const ACTIVE_STACK_STATUSES: readonly ComposeStackStatus[] = [
    'deploying',
    'removing',
]

export function composeHashOf(content: string): string {
    return createHash('sha256').update(content, 'utf8').digest('hex')
}

export function expectedHashConflict(
    content: string,
    expected: string | undefined
): string | null {
    if (expected === undefined) return null
    const actual = composeHashOf(content)
    if (actual === expected) return null
    return `Expected compose hash ${expected} does not match the submitted content (${actual})`
}

export function staleRowVersionReason(
    expected: number | undefined,
    current: number
): string | null {
    if (expected === undefined || expected === current) return null
    return `Stale row version: expected ${String(expected)}, current is ${String(current)}`
}

export function activeOperationReason(action: string): string {
    return `Another operation is already running on this stack; wait for it before ${action}`
}

/** Existing stack transitions for update/up/down/redeploy/git_sync. */
export function transitionFor(
    status: ComposeStackStatus,
    action: ComposeStackOperationAction
): ComposeStackTransition {
    if (status === 'removing') {
        return {
            ok: false,
            reason: `Stack is removing; ${action} is refused until removal finishes`,
        }
    }
    if (status === 'deploying') {
        return {
            ok: false,
            reason: `Stack is deploying; ${action} is refused while an operation is active`,
        }
    }
    switch (action) {
        case 'create':
        case 'adopt':
            return {
                ok: false,
                reason: `Stack already exists; ${action} only applies to a new stack`,
            }
        case 'update':
        case 'up':
        case 'down':
        case 'redeploy':
        case 'git_sync':
            // `up` on a running/degraded/failed stack is an explicit re-apply;
            // `down` on stopped is idempotent. Both still serialize through the
            // active-op lock above.
            return { ok: true }
    }
}

export function statusWhileActionRuns(
    action: ComposeStackOperationAction
): ComposeStackStatus | null {
    if (action === 'down') return 'removing'
    if (action === 'up' || action === 'redeploy') return 'deploying'
    return null
}

export function nextStatusAfterOutcome(
    action: ComposeStackOperationAction,
    outcome: 'succeeded' | 'partial' | 'failed' | 'refused',
    previous: ComposeStackStatus
): ComposeStackStatus {
    if (outcome === 'refused') return previous
    if (outcome === 'partial') return 'degraded'
    if (outcome === 'failed') return 'failed'
    if (action === 'down') return 'stopped'
    if (action === 'up' || action === 'redeploy') return 'running'
    if (action === 'adopt') return 'running'
    return previous
}

export function splitServiceOutcomes(
    results: Readonly<Record<string, ComposeStackServiceResult>>
): {
    readonly succeeded: string[]
    readonly failed: { readonly service: string; readonly error: string }[]
} {
    const succeeded: string[] = []
    const failed: { service: string; error: string }[] = []
    for (const [service, result] of Object.entries(results)) {
        if (result.status === 'succeeded') {
            succeeded.push(service)
        } else if (result.status === 'failed' || result.status === 'unknown') {
            failed.push({
                service,
                error: result.error ?? `service reported ${result.status}`,
            })
        }
    }
    return { succeeded, failed }
}

// ─── Ownership labels ──────────────────────────────────────────────────────

export type ComposeManagedResource = {
    readonly kind: 'container' | 'service'
    readonly id: string
    readonly name: string
    readonly labels: Readonly<Record<string, string>>
}

export type ComposeOwnershipClassification = {
    readonly owned: readonly ComposeManagedResource[]
    readonly conflicts: readonly {
        readonly resource: string
        readonly owner: string
    }[]
}

export function classifyComposeOwnership(
    resources: readonly ComposeManagedResource[],
    stack: {
        readonly id: string
        readonly name: string
        readonly origin: 'managed' | 'adopted'
    }
): ComposeOwnershipClassification {
    const owned: ComposeManagedResource[] = []
    const conflicts: {
        resource: string
        owner: string
    }[] = []
    for (const resource of resources) {
        const labels = resource.labels
        const ownerStackId =
            labels['deployer.stack_id'] ?? labels['deployer.deployment_id']
        const ownerDeploymentId = labels['deployer.deployment_id']
        const composeProject = labels['com.docker.compose.project']
        const stackNameLabel = labels['deployer.stack_name']
        const resourceName = `${resource.kind} ${resource.name || resource.id}`
        if (
            ownerStackId !== undefined &&
            ownerStackId !== '' &&
            ownerStackId !== stack.id
        ) {
            const matchesName =
                composeProject === stack.name || stackNameLabel === stack.name
            if (stack.origin === 'adopted' || matchesName) {
                conflicts.push({
                    resource: resourceName,
                    owner: ownerDeploymentId
                        ? `deployment ${ownerDeploymentId}`
                        : `stack ${ownerStackId}`,
                })
            }
            continue
        }
        if (ownerStackId === stack.id) {
            owned.push(resource)
            continue
        }
        if (
            stack.origin === 'adopted' &&
            (composeProject === stack.name || stackNameLabel === stack.name)
        ) {
            owned.push(resource)
            continue
        }
        if (
            composeProject === stack.name &&
            ownerStackId !== undefined &&
            ownerStackId !== stack.id
        ) {
            conflicts.push({
                resource: resourceName,
                owner: `stack ${ownerStackId}`,
            })
        }
    }
    return { owned, conflicts }
}

// ─── Logs ──────────────────────────────────────────────────────────────────

export const MAX_LOG_LINE_CHARS = 2_000
export const MAX_LOG_TAIL = 1_000
const REDACTIONS: readonly (readonly [RegExp, string])[] = [
    [
        /\b(DEPLOYER_RUNTIME_[A-Z0-9_]*|PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|APIKEY|PRIVATE_KEY)=([^\s"']+)/gi,
        '$1=[redacted]',
    ],
    [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, '$1 [redacted]'],
    [/(:\/\/[^:/\s]+:)([^@\s]+)(@)/g, '$1[redacted]$3'],
    [
        /(password|secret|token|api[_-]?key)(["']?\s*[:=]\s*["']?)([^"'\s,}]+)/gi,
        '$1$2[redacted]',
    ],
]

export function redactComposeLogLine(line: string): string {
    let redacted = line
    for (const [pattern, replacement] of REDACTIONS) {
        redacted = redacted.replace(pattern, replacement)
    }
    return redacted.slice(0, MAX_LOG_LINE_CHARS)
}

export function boundLogLines(
    lines: readonly string[],
    tail: number
): { readonly lines: readonly string[]; readonly truncated: boolean } {
    const limit = Math.max(1, Math.min(MAX_LOG_TAIL, Math.trunc(tail)))
    const bounded = lines.map(redactComposeLogLine)
    const truncated = bounded.length > limit
    return {
        lines: truncated ? bounded.slice(-limit) : bounded,
        truncated,
    }
}
