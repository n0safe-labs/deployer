import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { procedure } from '@deployer/nest-effect'
import { setupRelayContract } from '@deployer/setup-contracts/relay'
import type { SealedEnvelope } from '@deployer/setup-contracts/security'

import { SessionService } from './session.service'

import type { Observable } from 'rxjs'

/** The browser-facing relay surface (`/setup/relay/*`). */
@Controller()
export class SessionController {
    @Implement(setupRelayContract.session.describe)
    describe() {
        return procedure(setupRelayContract.session.describe).effect(
            function* ({ input, context }) {
                const sessions = yield* SessionService
                const result = yield* sessions.describe(input.query.sessionId)
                if (result.cookie !== undefined) {
                    context.response.setHeader('Set-Cookie', result.cookie)
                }
                return result.view
            }
        )
    }

    @Implement(setupRelayContract.session.hello)
    hello() {
        return procedure(setupRelayContract.session.hello).effect(function* ({
            input,
            context,
        }) {
            const sessions = yield* SessionService
            return yield* sessions.hello(input, context.request)
        })
    }

    @Implement(setupRelayContract.session.code)
    code() {
        return procedure(setupRelayContract.session.code).effect(function* ({
            input,
            context,
        }) {
            const sessions = yield* SessionService
            return yield* sessions.code(input, context.request)
        })
    }

    @Implement(setupRelayContract.session.status)
    status() {
        return procedure(setupRelayContract.session.status).effect(function* ({
            input,
            context,
        }) {
            const sessions = yield* SessionService
            return yield* sessions.status(
                input.query.sessionId,
                context.request
            )
        })
    }

    @Implement(setupRelayContract.session.command)
    command() {
        return procedure(setupRelayContract.session.command).effect(function* ({
            input,
            context,
        }) {
            const sessions = yield* SessionService
            return yield* sessions.command(input, context.request)
        })
    }

    @Implement(setupRelayContract.session.events)
    events() {
        return procedure(setupRelayContract.session.events).effect(function* ({
            input,
            context,
        }) {
            const sessions = yield* SessionService
            const events = yield* sessions.events(
                input.query.sessionId,
                input.query.afterSequence ?? afterSequenceOf(context.request),
                context.request
            )
            // The contract's observable output is typed as RxJS; the wire
            // is an event iterator and `.effect()` converts the Effect
            // Stream to an AsyncIterable at the boundary.
            return events as unknown as Observable<SealedEnvelope>
        })
    }
}

/**
 * The contract's GET input only carries `sessionId`. Replay is a transport
 * concern, so it is read from the standard SSE header or the query string; an
 * invalid value simply starts live rather than failing the subscription.
 */
function afterSequenceOf(request: {
    readonly url?: string
    readonly headers: Record<string, string | string[] | undefined>
}): number {
    const header = request.headers['last-event-id']
    if (typeof header === 'string' && /^\d+$/.test(header)) {
        return Number.parseInt(header, 10)
    }
    try {
        const url = new URL(request.url ?? '/', 'http://relay')
        const value = url.searchParams.get('afterSequence')
        if (value !== null && /^\d+$/.test(value)) {
            return Number.parseInt(value, 10)
        }
    } catch {
        // A malformed URL means a fresh subscription.
    }
    return 0
}
