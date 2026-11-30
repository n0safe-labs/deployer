/**
 * GENERATED — the `cluster` surface, delegated to `fleet`.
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

import { clusterContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class ClusterDelegationController {
    @Implement(clusterContract.getSnapshot)
    getSnapshot() {
        return procedure(clusterContract.getSnapshot)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .getSnapshot(input)
            })
    }

    @Implement(clusterContract.streamSnapshot)
    streamSnapshot() {
        return procedure(clusterContract.streamSnapshot)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .streamSnapshot(input)
            })
    }

    @Implement(clusterContract.listNodes)
    listNodes() {
        return procedure(clusterContract.listNodes)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .listNodes(input)
            })
    }

    @Implement(clusterContract.streamNodes)
    streamNodes() {
        return procedure(clusterContract.streamNodes)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .streamNodes(input)
            })
    }

    @Implement(clusterContract.getMaster)
    getMaster() {
        return procedure(clusterContract.getMaster)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .getMaster(input)
            })
    }

    @Implement(clusterContract.streamMaster)
    streamMaster() {
        return procedure(clusterContract.streamMaster)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .streamMaster(input)
            })
    }

    @Implement(clusterContract.updateNode)
    updateNode() {
        return procedure(clusterContract.updateNode)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .updateNode(input)
            })
    }

    @Implement(clusterContract.drainNode)
    drainNode() {
        return procedure(clusterContract.drainNode)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .drainNode(input)
            })
    }

    @Implement(clusterContract.activateNode)
    activateNode() {
        return procedure(clusterContract.activateNode)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .activateNode(input)
            })
    }

    @Implement(clusterContract.pauseNode)
    pauseNode() {
        return procedure(clusterContract.pauseNode)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .pauseNode(input)
            })
    }

    @Implement(clusterContract.promoteNode)
    promoteNode() {
        return procedure(clusterContract.promoteNode)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .promoteNode(input)
            })
    }

    @Implement(clusterContract.demoteNode)
    demoteNode() {
        return procedure(clusterContract.demoteNode)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .demoteNode(input)
            })
    }

    @Implement(clusterContract.removeNode)
    removeNode() {
        return procedure(clusterContract.removeNode)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .removeNode(input)
            })
    }

    @Implement(clusterContract.leaveSwarm)
    leaveSwarm() {
        return procedure(clusterContract.leaveSwarm)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .leaveSwarm(input)
            })
    }

    @Implement(clusterContract.listServices)
    listServices() {
        return procedure(clusterContract.listServices)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .listServices(input)
            })
    }

    @Implement(clusterContract.streamServices)
    streamServices() {
        return procedure(clusterContract.streamServices)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .streamServices(input)
            })
    }

    @Implement(clusterContract.scaleService)
    scaleService() {
        return procedure(clusterContract.scaleService)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .scaleService(input)
            })
    }

    @Implement(clusterContract.removeService)
    removeService() {
        return procedure(clusterContract.removeService)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .removeService(input)
            })
    }

    @Implement(clusterContract.rollbackService)
    rollbackService() {
        return procedure(clusterContract.rollbackService)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .rollbackService(input)
            })
    }

    @Implement(clusterContract.pruneImages)
    pruneImages() {
        return procedure(clusterContract.pruneImages)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .pruneImages(input)
            })
    }

    @Implement(clusterContract.listTasks)
    listTasks() {
        return procedure(clusterContract.listTasks)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .listTasks(input)
            })
    }

    @Implement(clusterContract.streamTasks)
    streamTasks() {
        return procedure(clusterContract.streamTasks)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .streamTasks(input)
            })
    }

    @Implement(clusterContract.getNodeResources)
    getNodeResources() {
        return procedure(clusterContract.getNodeResources)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .getNodeResources(input)
            })
    }

    @Implement(clusterContract.streamNodeResources)
    streamNodeResources() {
        return procedure(clusterContract.streamNodeResources)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .streamNodeResources(input)
            })
    }

    @Implement(clusterContract.getSwarmConfig)
    getSwarmConfig() {
        return procedure(clusterContract.getSwarmConfig)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .getSwarmConfig(input)
            })
    }

    @Implement(clusterContract.streamSwarmConfig)
    streamSwarmConfig() {
        return procedure(clusterContract.streamSwarmConfig)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .streamSwarmConfig(input)
            })
    }

    @Implement(clusterContract.setSwarmConfig)
    setSwarmConfig() {
        return procedure(clusterContract.setSwarmConfig)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .setSwarmConfig(input)
            })
    }
}
