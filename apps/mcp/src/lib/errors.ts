import type { ORPCErrorJSON } from '@orpc/client'

/**
 * Fixed, credential-free descriptions of Agent API failures.
 *
 * Upstream response bodies are never part of an error message: the Agent API
 * validates arguments, but its body may echo request data or internals, and a
 * model must only ever see this server's safe sentences.
 */
export type AgentApiErrorInfo = {
    readonly statusCode: number
    readonly code: string
    readonly message: string
}

export type AgentApiErrorData = {
    readonly statusCode: number
    readonly code: string
    readonly message: string
    readonly orpcCode: string
}

export type AgentApiErrorBody = ORPCErrorJSON<string, AgentApiErrorData>

const NETWORK_MESSAGE =
    'Could not reach the Deployer Agent API. Check DEPLOYER_AGENT_API_URL and that the Agent API is running.'

const TIMEOUT_MESSAGE =
    'The Deployer Agent API did not answer before the timeout.'

export function agentApiNetworkError(): AgentApiErrorInfo {
    return {
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: NETWORK_MESSAGE,
    }
}

export function agentApiTimeoutError(): AgentApiErrorInfo {
    return {
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: TIMEOUT_MESSAGE,
    }
}

export function agentApiErrorFromStatus(status: number): AgentApiErrorInfo {
    return {
        statusCode: status,
        code: agentApiCodeForStatus(status),
        message: agentApiMessageForStatus(status),
    }
}

function agentApiCodeForStatus(status: number): string {
    switch (status) {
        case 400:
            return 'BAD_REQUEST'
        case 401:
            return 'UNAUTHORIZED'
        case 403:
            return 'FORBIDDEN'
        case 404:
            return 'NOT_FOUND'
        case 409:
            return 'CONFLICT'
        case 422:
            return 'UNPROCESSABLE_CONTENT'
        case 429:
            return 'TOO_MANY_REQUESTS'
        case 500:
            return 'INTERNAL_SERVER_ERROR'
        case 502:
            return 'BAD_GATEWAY'
        case 503:
            return 'SERVICE_UNAVAILABLE'
        case 504:
            return 'GATEWAY_TIMEOUT'
        default:
            if (status >= 400 && status < 500) return 'BAD_REQUEST'
            if (status >= 500) return 'INTERNAL_SERVER_ERROR'
            return 'BAD_GATEWAY'
    }
}

function agentApiMessageForStatus(status: number): string {
    if (status === 401) {
        return 'The Deployer Agent API rejected the credential (401). Check DEPLOYER_API_TOKEN.'
    }
    if (status === 403) {
        return 'The Deployer Agent API refused this request (403): the token lacks access to that resource or action.'
    }
    if (status === 404) {
        return 'The Deployer Agent API has no such resource (404). The id may be wrong, or the token may not be allowed to see it.'
    }
    if (status === 409) {
        return 'The Deployer Agent API reported a conflict (409): the resource changed or the action is not allowed in its current state. Re-read it and try again.'
    }
    if (status === 429) {
        return 'The Deployer Agent API is rate-limiting requests (429). Wait and try again.'
    }
    if (status >= 500) {
        return `The Deployer Agent API failed (${String(status)}). Try again; if it persists, check the Agent API's logs.`
    }
    return `The Deployer Agent API refused the request (${String(status)}).`
}

/**
 * The exact ORPCErrorJSON shape OpenAPILink decodes into an ORPCError: only
 * `defined`, `code`, `message` and `data` at the top level, with the standard
 * domain-error payload fields under `data`.
 */
export function toAgentApiErrorJson(
    error: AgentApiErrorInfo
): AgentApiErrorBody {
    return {
        defined: false,
        code: error.code,
        message: error.message,
        data: {
            statusCode: error.statusCode,
            code: error.code,
            message: error.message,
            orpcCode: error.code,
        },
    }
}

/** A synthetic JSON failure response; the upstream body is never reused. */
export function agentApiErrorResponse(error: AgentApiErrorInfo): Response {
    return new Response(JSON.stringify(toAgentApiErrorJson(error)), {
        status: error.statusCode,
        headers: { 'content-type': 'application/json' },
    })
}
