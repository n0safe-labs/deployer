/**
 * GENERATED — the `mesh` surface, delegated to `fleet`.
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

import { meshContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class MeshDelegationController {
    @Implement(meshContract.ping)
    ping() {
        return procedure(meshContract.ping)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .ping(input)
            })
    }

    @Implement(meshContract.getLocalNode)
    getLocalNode() {
        return procedure(meshContract.getLocalNode)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .getLocalNode(input)
            })
    }

    @Implement(meshContract.getNodeMetrics)
    getNodeMetrics() {
        return procedure(meshContract.getNodeMetrics)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .getNodeMetrics(input)
            })
    }

    @Implement(meshContract.listPeers)
    listPeers() {
        return procedure(meshContract.listPeers)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .listPeers(input)
            })
    }

    @Implement(meshContract.listEventStreams)
    listEventStreams() {
        return procedure(meshContract.listEventStreams)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .listEventStreams(input)
            })
    }

    @Implement(meshContract.findEventStreamById)
    findEventStreamById() {
        return procedure(meshContract.findEventStreamById)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .findEventStreamById(input)
            })
    }

    @Implement(meshContract.subscribeEventStream)
    subscribeEventStream() {
        return procedure(meshContract.subscribeEventStream)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .subscribeEventStream(input)
            })
    }

    @Implement(meshContract.membershipSnapshot)
    membershipSnapshot() {
        return procedure(meshContract.membershipSnapshot)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .membershipSnapshot(input)
            })
    }

    @Implement(meshContract.streamTopology)
    streamTopology() {
        return procedure(meshContract.streamTopology)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .streamTopology(input)
            })
    }

    @Implement(meshContract.lookupResource)
    lookupResource() {
        return procedure(meshContract.lookupResource)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .lookupResource(input)
            })
    }

    @Implement(meshContract.issueJoinToken)
    issueJoinToken() {
        return procedure(meshContract.issueJoinToken)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .issueJoinToken(input)
            })
    }

    @Implement(meshContract.listJoinTokens)
    listJoinTokens() {
        return procedure(meshContract.listJoinTokens)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .listJoinTokens(input)
            })
    }

    @Implement(meshContract.revokeJoinToken)
    revokeJoinToken() {
        return procedure(meshContract.revokeJoinToken)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .revokeJoinToken(input)
            })
    }

    @Implement(meshContract.overlayAdmission)
    overlayAdmission() {
        return procedure(meshContract.overlayAdmission)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .overlayAdmission(input)
            })
    }

    @Implement(meshContract.retryOverlayAdmission)
    retryOverlayAdmission() {
        return procedure(meshContract.retryOverlayAdmission)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .retryOverlayAdmission(input)
            })
    }

    @Implement(meshContract.issueAdmission)
    issueAdmission() {
        return procedure(meshContract.issueAdmission)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .issueAdmission(input)
            })
    }

    @Implement(meshContract.listAdmissions)
    listAdmissions() {
        return procedure(meshContract.listAdmissions)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .listAdmissions(input)
            })
    }

    @Implement(meshContract.revokeAdmission)
    revokeAdmission() {
        return procedure(meshContract.revokeAdmission)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .revokeAdmission(input)
            })
    }

    @Implement(meshContract.describeAdmission)
    describeAdmission() {
        return procedure(meshContract.describeAdmission)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .describeAdmission(input)
            })
    }

    @Implement(meshContract.getNodeConfig)
    getNodeConfig() {
        return procedure(meshContract.getNodeConfig)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .getNodeConfig(input)
            })
    }

    @Implement(meshContract.updateNodeConfig)
    updateNodeConfig() {
        return procedure(meshContract.updateNodeConfig)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .updateNodeConfig(input)
            })
    }

    @Implement(meshContract.testNodeConfigDb)
    testNodeConfigDb() {
        return procedure(meshContract.testNodeConfigDb)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', meshContract)
                    .testNodeConfigDb(input)
            })
    }
}
