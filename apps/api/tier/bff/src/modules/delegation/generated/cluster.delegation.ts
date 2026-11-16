/**
 * GENERATED — the `cluster` surface, delegated to `fleet`.
 *
 * Every method here is a CALL ON A TYPED CLIENT, not a relayed request: the input the
 * handler receives is the one the contract declares, and the client accepts exactly that
 * type. The BFF is a CLIENT of the service — which is what lets the orchestrators call
 * several and join the answers, and what the removed proxy middleware could not do,
 * because it relayed bytes it never parsed.
 *
 * ── WHY THERE IS NO `requireAuth()` HERE ────────────────────────────────────
 * Authorization is a property of the PROCEDURE, and the service enforces it on the leg it
 * receives (it applies `requireAuth()`, `requireMesh()` and role gates to the procedures
 * that need them). Re-applying a blanket session requirement at the BFF would BREAK the
 * procedures that are legitimately public — the health probes, the mesh endpoints, the
 * setup surface — and would put one policy in two places, where the copy that drifts is
 * the one nobody reads. The caller's credentials still travel (see `service-auth-context`),
 * so the service decides with the real session in hand.
 *
 * ── WHY THE CLIENT BINDS THE NAMESPACE CONTRACT ─────────────────────────────
 * `clients.effectFor(service, <namespaceContract>)` — not the service's combined contract. The
 * combined one puts `list`/`findById`/`create`/`update`/`delete` on two namespaces at once
 * (project and service both declare them), so its client omits those from the root type and
 * `clients.crud.list(...)` would not compile. Binding the namespace keeps every call
 * unambiguous by construction, with no aliasing rules to remember.
 *
 * ── WHY THE HANDLER YIELDS THE CLIENTS ──────────────────────────────────────
 * Every endpoint here is `procedure(contract).effect(...)`, the one handler form the
 * requirement audit understands. The registry is an Effect service (`ServiceClients`), so a
 * missing provider is a build error rather than a boot-time `undefined`.
 *
 * Regenerate with `scripts/gen-bff-delegation.py`; do not hand-edit.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { clusterContract } from '@deployer/fleet-contracts'
import { procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class ClusterDelegationController {
    @Implement(clusterContract.getSnapshot)
    getSnapshot() {
        return procedure(clusterContract.getSnapshot).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .getSnapshot(input)
        })
    }

    @Implement(clusterContract.streamSnapshot)
    streamSnapshot() {
        return procedure(clusterContract.streamSnapshot).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .streamSnapshot(input)
        })
    }

    @Implement(clusterContract.listNodes)
    listNodes() {
        return procedure(clusterContract.listNodes).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .listNodes(input)
        })
    }

    @Implement(clusterContract.streamNodes)
    streamNodes() {
        return procedure(clusterContract.streamNodes).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .streamNodes(input)
        })
    }

    @Implement(clusterContract.getMaster)
    getMaster() {
        return procedure(clusterContract.getMaster).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .getMaster(input)
        })
    }

    @Implement(clusterContract.streamMaster)
    streamMaster() {
        return procedure(clusterContract.streamMaster).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .streamMaster(input)
        })
    }

    @Implement(clusterContract.updateNode)
    updateNode() {
        return procedure(clusterContract.updateNode).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .updateNode(input)
        })
    }

    @Implement(clusterContract.drainNode)
    drainNode() {
        return procedure(clusterContract.drainNode).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .drainNode(input)
        })
    }

    @Implement(clusterContract.activateNode)
    activateNode() {
        return procedure(clusterContract.activateNode).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .activateNode(input)
        })
    }

    @Implement(clusterContract.pauseNode)
    pauseNode() {
        return procedure(clusterContract.pauseNode).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .pauseNode(input)
        })
    }

    @Implement(clusterContract.promoteNode)
    promoteNode() {
        return procedure(clusterContract.promoteNode).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .promoteNode(input)
        })
    }

    @Implement(clusterContract.demoteNode)
    demoteNode() {
        return procedure(clusterContract.demoteNode).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .demoteNode(input)
        })
    }

    @Implement(clusterContract.removeNode)
    removeNode() {
        return procedure(clusterContract.removeNode).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .removeNode(input)
        })
    }

    @Implement(clusterContract.leaveSwarm)
    leaveSwarm() {
        return procedure(clusterContract.leaveSwarm).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .leaveSwarm(input)
        })
    }

    @Implement(clusterContract.listServices)
    listServices() {
        return procedure(clusterContract.listServices).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .listServices(input)
        })
    }

    @Implement(clusterContract.streamServices)
    streamServices() {
        return procedure(clusterContract.streamServices).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .streamServices(input)
        })
    }

    @Implement(clusterContract.scaleService)
    scaleService() {
        return procedure(clusterContract.scaleService).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .scaleService(input)
        })
    }

    @Implement(clusterContract.removeService)
    removeService() {
        return procedure(clusterContract.removeService).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .removeService(input)
        })
    }

    @Implement(clusterContract.rollbackService)
    rollbackService() {
        return procedure(clusterContract.rollbackService).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .rollbackService(input)
        })
    }

    @Implement(clusterContract.pruneImages)
    pruneImages() {
        return procedure(clusterContract.pruneImages).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .pruneImages(input)
        })
    }

    @Implement(clusterContract.listTasks)
    listTasks() {
        return procedure(clusterContract.listTasks).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .listTasks(input)
        })
    }

    @Implement(clusterContract.streamTasks)
    streamTasks() {
        return procedure(clusterContract.streamTasks).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .streamTasks(input)
        })
    }

    @Implement(clusterContract.getNodeResources)
    getNodeResources() {
        return procedure(clusterContract.getNodeResources).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .getNodeResources(input)
        })
    }

    @Implement(clusterContract.streamNodeResources)
    streamNodeResources() {
        return procedure(clusterContract.streamNodeResources).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', clusterContract)
                    .streamNodeResources(input)
            }
        )
    }

    @Implement(clusterContract.getSwarmConfig)
    getSwarmConfig() {
        return procedure(clusterContract.getSwarmConfig).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .getSwarmConfig(input)
        })
    }

    @Implement(clusterContract.streamSwarmConfig)
    streamSwarmConfig() {
        return procedure(clusterContract.streamSwarmConfig).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .streamSwarmConfig(input)
        })
    }

    @Implement(clusterContract.setSwarmConfig)
    setSwarmConfig() {
        return procedure(clusterContract.setSwarmConfig).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', clusterContract)
                .setSwarmConfig(input)
        })
    }
}
