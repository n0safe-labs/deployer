import { Context, type Effect } from 'effect'

/**
 * The runtime calls this BFF module makes, as one Effect key.
 *
 * ── WHY A STRUCTURAL PORT ───────────────────────────────────────────────────
 * The runtime contract (`@deployer/runtime-contracts` dev-sessions) is built
 * by the contracts worker in parallel; until it lands there is no router
 * object to hand `effectFor`. The port names the five logical calls in plain
 * input/output terms, the module binds it to the typed runtime client the
 * moment the contract exists (see dev-sessions.module.ts), and specs fake
 * the port directly. Payloads are `unknown`-shaped here because the mappers
 * whitelist them defensively (a leaked token/hash is dropped, never shown).
 *
 * The actor is always a separate argument sourced from the caller's session
 * by the controller — never a field of a request body, so a spoofed
 * `actor`/`subjectUserId` in a body cannot widen who the runtime acts for.
 */
export type DevSessionsRuntimeClient = {
    readonly start: (input: {
        readonly serviceId: string
        readonly actor: string
        readonly baseImageTag?: string
        readonly projectId?: string | null
    }) => Effect.Effect<unknown, unknown>
    readonly stop: (input: {
        readonly serviceId: string
        readonly actor: string
        readonly reason?: string
    }) => Effect.Effect<unknown, unknown>
    readonly heartbeat: (input: {
        readonly sessionId: string
        readonly token: string
        readonly actor: string
    }) => Effect.Effect<unknown, unknown>
    readonly current: (input: {
        readonly serviceId: string
        readonly actor: string
    }) => Effect.Effect<unknown, unknown>
    readonly history: (input: {
        readonly serviceId: string
        readonly sessionId: string
        readonly actor: string
        readonly limit?: number
    }) => Effect.Effect<unknown, unknown>
    readonly getCapability: (input: {
        readonly serviceId: string
        readonly environment: string
        readonly actor: string
    }) => Effect.Effect<unknown, unknown>
    readonly setCapability: (input: {
        readonly serviceId: string
        readonly environment: string
        readonly kind: string
        readonly enabled: boolean
        readonly allowDeployment: boolean
        readonly allowPreview: boolean
        readonly allowDevSession: boolean
        readonly actor: string
    }) => Effect.Effect<unknown, unknown>
}

export class DevSessionsRuntimePort extends Context.Service<
    DevSessionsRuntimePort,
    DevSessionsRuntimeClient
>()('bff/DevSessionsRuntimePort') {}
