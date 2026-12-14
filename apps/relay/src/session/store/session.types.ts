import type {
    relayAcceptedSchema,
    relayCodeInputSchema,
    relayCreateSessionInputSchema,
    relayCreateSessionOutputSchema,
    relayDescribeOutputSchema,
    relayHelloInputSchema,
    relayRevokeInputSchema,
    relaySessionStateSchema,
    relayStatusOutputSchema,
    setupTunnelContract,
} from '@deployer/setup-contracts'
import type { SealedEnvelope } from '@deployer/setup-contracts/security'

import type { RelayHttpRequest } from '../../relay-context'
import type { ContractRouterClient } from '@orpc/contract'
import type { WebSocket } from 'ws'
import type z from 'zod/v4'

export type RelaySessionState = z.output<typeof relaySessionStateSchema>
export type RelaySessionMode = 'first-run' | 'configure'

export type RelayCreateSessionInput = z.output<
    typeof relayCreateSessionInputSchema
>
export type RelayCreateSessionOutput = z.output<
    typeof relayCreateSessionOutputSchema
>
export type RelayDescribeOutput = z.output<typeof relayDescribeOutputSchema>
export type RelayStatusOutput = z.output<typeof relayStatusOutputSchema>
export type RelayHelloInput = z.output<typeof relayHelloInputSchema>
export type RelayCodeInput = z.output<typeof relayCodeInputSchema>
export type RelayRevokeInput = z.output<typeof relayRevokeInputSchema>
export type RelayAccepted = z.output<typeof relayAcceptedSchema>

/** The advisory mirror. Never used for authorization. */
export type RelaySessionRecord = {
    readonly id: string
    state: RelaySessionState
    readonly protocolVersion: number
    readonly uiVersion: string
    readonly deploymentVersion: string
    readonly mode: RelaySessionMode
    readonly claimCommitment: string | null
    readonly keyMac: string
    readonly cliPublicKey: string
    readonly cliNonce: string
    readonly idempotencyKey: string
    tunnelHash: string
    browserCookieHash: string | null
    readonly createdAt: number
    updatedAt: number
    readonly expiresAt: number
    idleExpiresAt: number | null
    cliConnectedAt: number | null
    browserConnectedAt: number | null
    pairedAt: number | null
    completedAt: number | null
    terminalAt: number | null
    lastFrameAt: number
    lastCommandSequence: number
    lastEventSequence: number
    handshakeAttempts: number
    handshakeLockedUntil: number | null
    commandsWindowStartedAt: number
    commandsInWindow: number
    eventsWindowStartedAt: number
    eventsInWindow: number
    closeReason: string | null
}

export type RelayDescribeResult = {
    readonly view: RelayDescribeOutput
    /** Set only when the relay minted a new routing ticket for this call. */
    readonly cookie?: string
}

export type RelaySessionStorePatch = Partial<
    Omit<RelaySessionRecord, 'id' | 'createdAt'>
>

export type RelayTunnelClient = ContractRouterClient<typeof setupTunnelContract>

/**
 * One accepted CLI tunnel. The socket is already authenticated and the link is
 * bound to it; there is no redial in the relay. A closed socket discards it.
 */
export type RelayTunnelEntry = {
    readonly sessionId: string
    readonly socket: WebSocket
    readonly client: RelayTunnelClient
    readonly connectedAt: number
    readonly abort: AbortController
    readonly pump: Promise<void>
}

/** The cookie presented by a browser call, already parsed. */
export type RelayBrowserRequest = {
    readonly request: RelayHttpRequest
    readonly cookieTicket: string | undefined
}

export type RelayEventEnvelope = SealedEnvelope
