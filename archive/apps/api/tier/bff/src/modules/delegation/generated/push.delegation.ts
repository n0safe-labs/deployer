/**
 * GENERATED — the `push` surface, delegated to `identity`.
 *
 * Every method here is a CALL ON A TYPED CLIENT, not a relayed request: the input the
 * handler receives is the one the contract declares, and the client accepts exactly that
 * type. The BFF is a CLIENT of the service — which is what lets the orchestrators call
 * several and join the answers, and what the removed proxy middleware could not do,
 * because it relayed bytes it never parsed.
 *
 * ── WHY THERE IS NO `requireAuth()` HERE, AND WHAT IS DECLARED INSTEAD ──────
 * Authorization is a property of the PROCEDURE, and the service enforces it on the leg it
 * receives (it applies `requireAuth()`, `requireMesh()` and role gates to the procedures
 * that need them). Re-applying a blanket session requirement at the BFF would BREAK the
 * procedures that are legitimately public — the health probes, the mesh endpoints, the
 * setup surface — and would put one policy in two places, where the copy that drifts is
 * the one nobody reads. The caller's credentials still travel (see `service-auth-context`),
 * so the service decides with the real session in hand.
 *
 * `accessDelegated(reason)` says exactly that to the boot audit: the decision belongs to
 * `identity`, and this route is listed in the audit's delegated surface rather than in the
 * public one. It is a declaration, not an omission — an empty chain would make the BFF
 * unenforceable, which is what `AUTHZ-012` exists to remove.
 *
 * ── WHY THE CLIENT BINDS THE NAMESPACE CONTRACT ─────────────────────────────
 * `clients.effectFor(service, <namespaceContract>)` — not the service's combined contract. The
 * combined one puts `list`/`findById`/`create`/`update`/`delete` on two namespaces at once
 * (project and service both declare them), so its client omits those from the root type and
 * `clients.crud.list(...)` would not compile. Binding the namespace keeps every call
 * unambiguous by construction, with no aliasing rules to remember.
 *
 * ── WHY THE HANDLER YIELDS THE CLIENTS ──────────────────────────────────────
 * Every endpoint here is `procedure(contract).use(accessDelegated(…)).effect(...)`, the one
 * handler form the requirement audit understands. The registry is an Effect service
 * (`ServiceClients`), so a missing provider is a build error rather than a boot-time `undefined`.
 *
 * Regenerate with `scripts/gen-bff-delegation.py`; do not hand-edit.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { pushContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class PushDelegationController {
    @Implement(pushContract.subscribe)
    subscribe() {
        return procedure(pushContract.subscribe)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .subscribe(input)
            })
    }

    @Implement(pushContract.unsubscribe)
    unsubscribe() {
        return procedure(pushContract.unsubscribe)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .unsubscribe(input)
            })
    }

    @Implement(pushContract.getPublicKey)
    getPublicKey() {
        return procedure(pushContract.getPublicKey)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .getPublicKey(input)
            })
    }

    @Implement(pushContract.getSubscriptions)
    getSubscriptions() {
        return procedure(pushContract.getSubscriptions)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .getSubscriptions(input)
            })
    }

    @Implement(pushContract.sendTestNotification)
    sendTestNotification() {
        return procedure(pushContract.sendTestNotification)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .sendTestNotification(input)
            })
    }

    @Implement(pushContract.getStats)
    getStats() {
        return procedure(pushContract.getStats)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .getStats(input)
            })
    }

    @Implement(pushContract.channels.list)
    channels_list() {
        return procedure(pushContract.channels.list)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .channels.list(input)
            })
    }

    @Implement(pushContract.channels.create)
    channels_create() {
        return procedure(pushContract.channels.create)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .channels.create(input)
            })
    }

    @Implement(pushContract.channels.update)
    channels_update() {
        return procedure(pushContract.channels.update)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .channels.update(input)
            })
    }

    @Implement(pushContract.channels.delete)
    channels_delete() {
        return procedure(pushContract.channels.delete)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .channels.delete(input)
            })
    }

    @Implement(pushContract.channels.test)
    channels_test() {
        return procedure(pushContract.channels.test)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .channels.test(input)
            })
    }

    @Implement(pushContract.channels.deliveries)
    channels_deliveries() {
        return procedure(pushContract.channels.deliveries)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', pushContract)
                    .channels.deliveries(input)
            })
    }
}
