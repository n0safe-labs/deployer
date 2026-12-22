import { approvalBindingFor } from './approval-binding'
import { BffError, describeBffError } from './errors'
import { safeMessage } from './redact'
import { ToolExecutionError } from '../tools/types'

import type { ApprovalRequestBinding } from './approval-binding'
import type { ToolContext } from '../tools/types'

/** BFF routes the MCP server uses to request and consume action-bound approvals. */
export const APPROVAL_ACTION_PATH = '/approvals/action'
export const APPROVAL_REQUIRE_ACTION_PATH = '/approvals/require-action'
/** Dashboard inbox surface where a different human decides with their own passkey. */
export const APPROVAL_PATH = '/inbox/approvals'

const APPROVAL_CODES = [
    'approval_policy_missing',
    'approval_expired',
    'approval_already_consumed',
    'approval_required',
] as const

type ApprovalCode = (typeof APPROVAL_CODES)[number]

const asRecord = (value: unknown): Record<string, unknown> | null =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null

function approvalCodeOf(error: BffError): ApprovalCode | null {
    const text = error.upstreamMessage
    if (text === undefined) return null
    for (const code of APPROVAL_CODES) {
        if (text.includes(code)) return code
    }
    return null
}

function approvalRequestRefusal(error: BffError): string {
    const code = approvalCodeOf(error)
    if (code === 'approval_policy_missing') {
        return 'The Deployer API refused the approval request: no approval policy is configured (approval_policy_missing). No plan was created and no write was made.'
    }
    if (error.kind !== 'http') {
        return `${describeBffError(error)} No plan was created and no write was made.`
    }
    const status = error.status ?? 0
    if (status === 401) {
        return 'The Deployer API rejected the credential (401) while requesting action approval. No plan was created and no write was made.'
    }
    if (status === 403) {
        return 'The Deployer API refused the approval request (403). No plan was created and no write was made.'
    }
    if (status === 409) {
        return 'The Deployer API reported an approval request conflict (409). No plan was created and no write was made.'
    }
    return `The Deployer API refused the approval request (${String(status)}${code === null ? '' : ` ${code}`}). No plan was created and no write was made.`
}

function approvalRequireRefusal(error: BffError | null): string {
    const code = error === null ? 'approval_required' : approvalCodeOf(error)
    if (code === 'approval_policy_missing') {
        return 'The Deployer API refused this action: no approval policy is configured (approval_policy_missing), so a different human’s passkey approval in the dashboard cannot authorize it. No write was made.'
    }
    if (code === 'approval_expired') {
        return 'The approval for this action expired (approval_expired). Create a new plan and wait for a different human’s passkey approval in the dashboard. No write was made.'
    }
    if (code === 'approval_already_consumed') {
        return 'The approval for this action was already consumed (approval_already_consumed). Create a new plan and wait for a different human’s passkey approval in the dashboard. No write was made.'
    }
    if (code === 'approval_required') {
        return 'This action needs approval by a different human (approval_required). Wait for them to approve this exact action with their passkey in the dashboard, then call the tool again with approve: true and the same planHash. No write was made.'
    }
    const status = error?.status
    if (status === 401) {
        return 'The Deployer API rejected the credential (401) while checking this action’s approval. A different human must approve this exact action with their passkey in the dashboard. No write was made.'
    }
    if (status === 403) {
        return 'The Deployer API refused this action’s approval check (403). A different human must approve this exact action with their passkey in the dashboard. No write was made.'
    }
    if (status === 409) {
        return 'The Deployer API reported an approval conflict (409). A different human must approve this exact action with their passkey in the dashboard. No write was made.'
    }
    if (status !== undefined) {
        return `The Deployer API refused this action’s approval check (${String(status)}). A different human must approve this exact action with their passkey in the dashboard. No write was made.`
    }
    return 'The Deployer API refused this action’s approval check. A different human must approve this exact action with their passkey in the dashboard. No write was made.'
}

function reasonFor(tool: string, summary: string): string {
    const bounded = safeMessage(`MCP write plan: ${tool} — ${summary}`, 2_000)
    return (
        bounded ??
        `MCP write plan: ${tool} — review this action in the dashboard.`
    )
}

/**
 * Create a pending action-bound approval request for a write plan.
 *
 * The requester is the MCP credential's own account; the BFF/identity derive it
 * from the request and never trust a caller-supplied requester id. No approval is
 * decided here: a different human approves the exact binding in the dashboard.
 */
export async function requestActionApproval(
    context: Pick<ToolContext, 'bff'>,
    input: {
        readonly tool: string
        readonly action: Readonly<Record<string, unknown>>
        readonly summary: string
    }
): Promise<ApprovalRequestBinding> {
    const binding = approvalBindingFor(input.tool, input.action)
    let response: unknown
    try {
        response = await context.bff.postJson(APPROVAL_ACTION_PATH, {
            actionType: binding.actionType,
            actionId: binding.actionId,
            resourceHash: binding.resourceHash,
            scope: { tool: input.tool },
            reason: reasonFor(input.tool, input.summary),
        })
    } catch (error) {
        if (error instanceof BffError) {
            throw new ToolExecutionError(approvalRequestRefusal(error))
        }
        throw error
    }
    const record = asRecord(response)
    if (record === null) {
        throw new ToolExecutionError(
            'The Deployer API returned an unreadable approval request response. No plan was created and no write was made.'
        )
    }
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    if (id.length === 0) {
        throw new ToolExecutionError(
            'The Deployer API returned an approval request without an id. No plan was created and no write was made.'
        )
    }
    const checks = [
        ['actionType', binding.actionType],
        ['actionId', binding.actionId],
        ['resourceHash', binding.resourceHash],
        ['actionHash', binding.actionHash],
    ] as const
    for (const [field, expected] of checks) {
        const actual = record[field]
        if (typeof actual === 'string' && actual !== expected) {
            throw new ToolExecutionError(
                'The Deployer API returned an approval request bound to a different action. No plan was created and no write was made.'
            )
        }
    }
    return { ...binding, requestId: id }
}

/**
 * Ask the BFF/identity to consume the exact action-bound approval before a write.
 *
 * Requires an approved, unexpired, unconsumed request for this exact binding by
 * the requester. A refusal throws a safe typed error and the caller must not write.
 */
export async function requireActionApproval(
    context: Pick<ToolContext, 'bff'>,
    binding: Omit<ApprovalRequestBinding, 'requestId'>
): Promise<void> {
    let response: unknown
    try {
        response = await context.bff.postJson(APPROVAL_REQUIRE_ACTION_PATH, {
            actionType: binding.actionType,
            actionId: binding.actionId,
            resourceHash: binding.resourceHash,
            actionHash: binding.actionHash,
        })
    } catch (error) {
        if (error instanceof BffError) {
            throw new ToolExecutionError(approvalRequireRefusal(error))
        }
        throw error
    }
    const record = asRecord(response)
    if (record === null || record.allowed !== true) {
        throw new ToolExecutionError(approvalRequireRefusal(null))
    }
}
