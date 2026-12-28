import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'

import { agentContract } from '@deployer/agent-contracts'
import type { AgentContract } from '@deployer/agent-contracts'
import {
    combineSignals,
    timeoutSignal,
} from '@deployer/orpc-utils/client/fetch-with-timeout'
import type { FetchLikeCall } from '@deployer/orpc-utils/client/fetch-with-timeout'

import { normalizeAgentApiUrl } from '../config/config'
import {
    agentApiErrorFromStatus,
    agentApiErrorResponse,
    agentApiNetworkError,
    agentApiTimeoutError,
} from '../lib/errors'

import type { ContractRouterClient } from '@orpc/contract'

export type { FetchLikeCall } from '@deployer/orpc-utils/client/fetch-with-timeout'

export type AgentClient = ContractRouterClient<AgentContract>

export type AgentClientOptions = {
    readonly agentApiUrl: string
    readonly token: string
    readonly fetchImpl?: FetchLikeCall
    readonly timeoutMs?: number
}

/** Default per-call deadline. Every call is bounded; no call is retried. */
export const DEFAULT_AGENT_TIMEOUT_MS = 30_000

/** Ceiling for an explicit config value, so a request can never be unbounded. */
const MAX_AGENT_TIMEOUT_MS = 300_000

const USER_AGENT = 'deployer-mcp/0.3.0'
const API_KEY_PREFIX = 'dk_'

export function resolveAgentTimeoutMs(timeoutMs?: number): number {
    if (
        timeoutMs === undefined ||
        !Number.isFinite(timeoutMs) ||
        timeoutMs < 0
    ) {
        return DEFAULT_AGENT_TIMEOUT_MS
    }
    return Math.min(Math.floor(timeoutMs), MAX_AGENT_TIMEOUT_MS)
}

export function buildAgentHeaders(token: string): Record<string, string> {
    const headers: Record<string, string> = {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        'user-agent': USER_AGENT,
    }
    // Better Auth's api-key plugin reads this spelling; a `dk_` token also
    // verifies as a bearer, so both are safe to send.
    if (token.startsWith(API_KEY_PREFIX)) {
        headers['x-api-key'] = token
    }
    return headers
}

export function splitAgentApiUrl(agentApiUrl: string): {
    readonly origin: string
    readonly basePath: `/${string}`
} {
    const url = new URL(normalizeAgentApiUrl(agentApiUrl))
    const path = url.pathname.replace(/\/+$/u, '')
    return {
        origin: url.origin,
        basePath: path.length === 0 ? '/' : `/${path.slice(1)}`,
    }
}

function createSafeFetch(
    fetchImpl: FetchLikeCall,
    timeoutMs: number
): FetchLikeCall {
    return async (url, init) => {
        const parentSignal = init.signal ?? undefined
        const deadline = timeoutSignal(timeoutMs)
        const combined = combineSignals(deadline, parentSignal)

        let response: Response
        try {
            response = await fetchImpl(url, {
                ...init,
                redirect: 'error',
                signal: combined.signal,
            })
        } catch {
            return agentApiErrorResponse(
                deadline.aborted
                    ? agentApiTimeoutError()
                    : agentApiNetworkError()
            )
        } finally {
            combined.cleanup()
        }

        if (!response.ok) {
            if (response.body !== null) {
                await response.body.cancel().catch(() => undefined)
            }
            return agentApiErrorResponse(
                agentApiErrorFromStatus(response.status)
            )
        }
        return response
    }
}

export function createAgentClient(options: AgentClientOptions): AgentClient {
    const { origin, basePath } = splitAgentApiUrl(options.agentApiUrl)
    const timeoutMs = resolveAgentTimeoutMs(options.timeoutMs)
    const fetchImpl: FetchLikeCall =
        options.fetchImpl ?? ((input, init) => fetch(input, init))
    const link = new OpenAPILink(agentContract, {
        origin,
        url: basePath,
        fetch: createSafeFetch(fetchImpl, timeoutMs),
        headers: () => buildAgentHeaders(options.token),
    })
    return createORPCClient<ContractRouterClient<AgentContract>>(link)
}
