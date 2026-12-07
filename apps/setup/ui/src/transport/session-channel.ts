import type { SetupProbeDbResult } from '@deployer/contracts-entities'
import type {
    SetupConfigurationUpdate,
    SetupEvent,
    SetupSessionContract,
    SetupSnapshot,
} from '@deployer/setup-contracts'

import type { ContractRouterClient } from '@orpc/contract'

/**
 * The typed port over the inner engine contract. It is deliberately smaller
 * than the oRPC client: screens and hooks depend on this interface, and the
 * adapters are the only places that know whether the call crosses the local CLI
 * bridge or the hosted relay's sealed envelope.
 *
 * The hosted adapter speaks `setupRelayContract` to the relay and unwraps the
 * inner procedures through its codec; this port stays the shape every screen
 * sees, so there is no second setup state machine.
 *
 * `events` is an async iterable over the contract's event iterator. The oRPC
 * link owns the SSE framing; this interface never sees a raw SSE frame.
 */
export type SetupSessionClient = ContractRouterClient<SetupSessionContract>

type ClientInput<T extends (...args: never[]) => unknown> = NonNullable<
    Parameters<T>[0]
>

export type SetupUpdateInput = ClientInput<
    SetupSessionClient['session']['update']
>
export type SetupValidationView = Awaited<
    ReturnType<SetupSessionClient['session']['validate']>
>
export type SetupPreflightReport = Awaited<
    ReturnType<SetupSessionClient['session']['preflight']>
>
export type SetupDestinationView = Awaited<
    ReturnType<SetupSessionClient['session']['destination']>
>
export type SetupSessionHealth = Awaited<
    ReturnType<SetupSessionClient['session']['health']>
>
export type SetupSessionDraft = Awaited<
    ReturnType<SetupSessionClient['session']['draft']>
>
export type SetupEventIterator = Awaited<
    ReturnType<SetupSessionClient['session']['events']>
>
/** The contract's event union, imported rather than redefined. */
export type SetupStreamEvent = SetupEvent
export type SetupProbeInput = ClientInput<
    SetupSessionClient['session']['probeDatabase']
>
export type SetupProbeResult = Awaited<
    ReturnType<SetupSessionClient['session']['probeDatabase']>
>
export type SetupMeshStatus = Awaited<
    ReturnType<SetupSessionClient['session']['mesh']['status']>
>
export type SetupMeshJoinInput = ClientInput<
    SetupSessionClient['session']['mesh']['join']
>
export type SetupMeshJoinResult = Awaited<
    ReturnType<SetupSessionClient['session']['mesh']['join']>
>
export type SetupMeshTokenInput = ClientInput<
    SetupSessionClient['session']['mesh']['token']
>
export type SetupMeshTokenResult = Awaited<
    ReturnType<SetupSessionClient['session']['mesh']['token']>
>

export interface SetupStreamOptions {
    readonly afterSequence?: number
    readonly signal: AbortSignal
}

export interface SetupMeshChannel {
    status(): Promise<SetupMeshStatus>
    join(input: SetupMeshJoinInput): Promise<SetupMeshJoinResult>
    token(input: SetupMeshTokenInput): Promise<SetupMeshTokenResult>
}

export interface SetupSessionChannel {
    readonly mode: 'local' | 'hosted'
    /** Human-readable transport, for diagnostics only. Never a credential. */
    readonly transportLabel: string

    snapshot(): Promise<SetupSnapshot>
    draft(): Promise<SetupSessionDraft>
    events(options: SetupStreamOptions): AsyncIterable<SetupStreamEvent>

    update(input: SetupConfigurationUpdate): Promise<SetupSnapshot>
    validate(input: { readonly revision: number }): Promise<SetupValidationView>
    apply(input: {
        readonly revision: number
        readonly operationId: string
        readonly retry?: boolean
    }): Promise<SetupSnapshot>
    cancel(input: { readonly operationId?: string }): Promise<SetupSnapshot>
    retry(input: { readonly operationId: string }): Promise<SetupSnapshot>

    preflight(): Promise<SetupPreflightReport>
    probeDatabase(input: SetupProbeInput): Promise<SetupProbeResult>
    destination(): Promise<SetupDestinationView>
    health(): Promise<SetupSessionHealth>

    /**
     * The mesh door. Local mode calls the node-agent-backed bridge directly;
     * hosted mode forwards the same `session.mesh.*` procedures encrypted to
     * the CLI, which owns the node. It is never a separate relay surface.
     */
    readonly mesh: SetupMeshChannel | null

    /**
     * Hosted-only fallback: pair with the short code printed by the CLI when
     * this page has neither the claim fragment nor a resume record. The normal
     * sealed channel is used immediately after this resolves.
     */
    pairWithCode?(input: {
        readonly sessionId: string
        readonly code: string
    }): Promise<void>

    /**
     * Forget the hosted resume record and close this tab's channel. Local mode
     * has nothing persisted, so it only resolves.
     */
    unpair(): Promise<void>

    close(): Promise<void>
}

export type { SetupEvent, SetupSnapshot, SetupProbeDbResult }
