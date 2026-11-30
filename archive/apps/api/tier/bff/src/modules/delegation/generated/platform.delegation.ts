/**
 * GENERATED — the `platform` surface, delegated to `fleet`.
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
 * `fleet`, and this route is listed in the audit's delegated surface rather than in the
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

import { platformContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class PlatformDelegationController {
    @Implement(platformContract.registerAppInstance)
    registerAppInstance() {
        return procedure(platformContract.registerAppInstance)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .registerAppInstance(input)
            })
    }

    @Implement(platformContract.heartbeatAppInstance)
    heartbeatAppInstance() {
        return procedure(platformContract.heartbeatAppInstance)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .heartbeatAppInstance(input)
            })
    }

    @Implement(platformContract.listAppInstances)
    listAppInstances() {
        return procedure(platformContract.listAppInstances)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .listAppInstances(input)
            })
    }

    @Implement(platformContract.revokeAppInstance)
    revokeAppInstance() {
        return procedure(platformContract.revokeAppInstance)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .revokeAppInstance(input)
            })
    }

    @Implement(platformContract.getManagedWebState)
    getManagedWebState() {
        return procedure(platformContract.getManagedWebState)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .getManagedWebState(input)
            })
    }

    @Implement(platformContract.toggleManagedWeb)
    toggleManagedWeb() {
        return procedure(platformContract.toggleManagedWeb)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .toggleManagedWeb(input)
            })
    }

    @Implement(platformContract.restartManagedWeb)
    restartManagedWeb() {
        return procedure(platformContract.restartManagedWeb)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .restartManagedWeb(input)
            })
    }

    @Implement(platformContract.setManagedWebOrigin)
    setManagedWebOrigin() {
        return procedure(platformContract.setManagedWebOrigin)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .setManagedWebOrigin(input)
            })
    }

    @Implement(platformContract.enableManagedWebTunnel)
    enableManagedWebTunnel() {
        return procedure(platformContract.enableManagedWebTunnel)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .enableManagedWebTunnel(input)
            })
    }

    @Implement(platformContract.disableManagedWebTunnel)
    disableManagedWebTunnel() {
        return procedure(platformContract.disableManagedWebTunnel)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', platformContract)
                    .disableManagedWebTunnel(input)
            })
    }
}
