import { Context, Effect } from 'effect'

import type {
    AcmeHttp01AttemptsOutput,
    AcmeHttp01AttemptView,
    AcmeHttp01CancelInput,
    AcmeHttp01ListOutput,
    AcmeHttp01ListQuery,
    AcmeHttp01OrderView,
    AcmeHttp01StartInput,
} from '@deployer/bff-contracts/modules/acme-http01/schemas'
import { acmeHttp01Contract as fleetAcmeHttp01Contract } from '@deployer/fleet-contracts/modules/acme-http01/contracts'

import { AcmeHttp01ClientsPort } from './acme-http01.clients.port'

export type AcmeHttp01ServiceShape = {
    readonly start: (
        input: AcmeHttp01StartInput
    ) => Effect.Effect<AcmeHttp01OrderView, unknown, AcmeHttp01ClientsPort>
    readonly resume: (
        id: string
    ) => Effect.Effect<AcmeHttp01OrderView, unknown, AcmeHttp01ClientsPort>
    readonly status: (
        id: string
    ) => Effect.Effect<AcmeHttp01OrderView, unknown, AcmeHttp01ClientsPort>
    readonly list: (
        query: AcmeHttp01ListQuery
    ) => Effect.Effect<AcmeHttp01ListOutput, unknown, AcmeHttp01ClientsPort>
    readonly cancel: (
        id: string,
        input?: AcmeHttp01CancelInput
    ) => Effect.Effect<AcmeHttp01OrderView, unknown, AcmeHttp01ClientsPort>
    readonly retry: (
        id: string
    ) => Effect.Effect<AcmeHttp01OrderView, unknown, AcmeHttp01ClientsPort>
    readonly attempts: (
        id: string
    ) => Effect.Effect<AcmeHttp01AttemptsOutput, unknown, AcmeHttp01ClientsPort>
}

/**
 * BFF ACME HTTP-01 order screen service.
 *
 * No rule lives here: fleet owns the state machine, persistence, encryption
 * and refusal mapping; the BFF delegates with the caller's credentials via
 * `ServiceClientRegistry.effectFor('fleet', acmeHttp01Contract)` and returns
 * the persisted secret-free order view.
 */
export class AcmeHttp01Service extends Context.Service<
    AcmeHttp01Service,
    AcmeHttp01ServiceShape
>()('bff/AcmeHttp01Service') {
    static readonly live = class AcmeHttp01ServiceImpl implements AcmeHttp01ServiceShape {
        start(
            input: AcmeHttp01StartInput
        ): ReturnType<AcmeHttp01ServiceShape['start']> {
            return Effect.gen(function* () {
                const clients = yield* AcmeHttp01ClientsPort
                const orders = clients.effectFor(
                    'fleet',
                    fleetAcmeHttp01Contract
                )
                return yield* orders.start(input)
            })
        }

        resume(id: string): ReturnType<AcmeHttp01ServiceShape['resume']> {
            return Effect.gen(function* () {
                const clients = yield* AcmeHttp01ClientsPort
                const orders = clients.effectFor(
                    'fleet',
                    fleetAcmeHttp01Contract
                )
                // Fleet's resume contract currently inherits create()'s required
                // Order body; the runtime request and handler use params only.
                // Remove this assertion once that contract declares no body.
                return yield* orders.resume({
                    params: { id },
                } as unknown as Parameters<typeof orders.resume>[0])
            })
        }

        status(id: string): ReturnType<AcmeHttp01ServiceShape['status']> {
            return Effect.gen(function* () {
                const clients = yield* AcmeHttp01ClientsPort
                const orders = clients.effectFor(
                    'fleet',
                    fleetAcmeHttp01Contract
                )
                return yield* orders.status({ params: { id } })
            })
        }

        list(
            query: AcmeHttp01ListQuery
        ): ReturnType<AcmeHttp01ServiceShape['list']> {
            return Effect.gen(function* () {
                const clients = yield* AcmeHttp01ClientsPort
                const orders = clients.effectFor(
                    'fleet',
                    fleetAcmeHttp01Contract
                )
                return yield* orders.list({ query })
            })
        }

        cancel(
            id: string,
            input: AcmeHttp01CancelInput = {}
        ): ReturnType<AcmeHttp01ServiceShape['cancel']> {
            return Effect.gen(function* () {
                const clients = yield* AcmeHttp01ClientsPort
                const orders = clients.effectFor(
                    'fleet',
                    fleetAcmeHttp01Contract
                )
                return yield* orders.cancel({
                    params: { id },
                    body: input,
                })
            })
        }

        retry(id: string): ReturnType<AcmeHttp01ServiceShape['retry']> {
            return Effect.gen(function* () {
                const clients = yield* AcmeHttp01ClientsPort
                const orders = clients.effectFor(
                    'fleet',
                    fleetAcmeHttp01Contract
                )
                return yield* orders.retry({
                    params: { id },
                    body: {},
                })
            })
        }

        attempts(id: string): ReturnType<AcmeHttp01ServiceShape['attempts']> {
            return Effect.gen(function* () {
                const clients = yield* AcmeHttp01ClientsPort
                const orders = clients.effectFor(
                    'fleet',
                    fleetAcmeHttp01Contract
                )
                return yield* orders.attempts({ params: { id } })
            })
        }
    }
}

export type { AcmeHttp01AttemptView }
