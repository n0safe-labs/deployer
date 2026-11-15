/**
 * GENERATED — the `nodes` surface, delegated to `fleet`.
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

import { nodesContract } from '@deployer/fleet-contracts'
import { procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class NodesDelegationController {
    @Implement(nodesContract.listServers)
    listServers() {
        return procedure(nodesContract.listServers).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', nodesContract)
                .listServers(input)
        })
    }

    @Implement(nodesContract.setServerCapacity)
    setServerCapacity() {
        return procedure(nodesContract.setServerCapacity).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', nodesContract)
                .setServerCapacity(input)
        })
    }

    @Implement(nodesContract.listAllocations)
    listAllocations() {
        return procedure(nodesContract.listAllocations).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', nodesContract)
                .listAllocations(input)
        })
    }

    @Implement(nodesContract.listMyAllocations)
    listMyAllocations() {
        return procedure(nodesContract.listMyAllocations).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', nodesContract)
                .listMyAllocations(input)
        })
    }

    @Implement(nodesContract.upsertAllocation)
    upsertAllocation() {
        return procedure(nodesContract.upsertAllocation).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', nodesContract)
                .upsertAllocation(input)
        })
    }

    @Implement(nodesContract.deleteAllocation)
    deleteAllocation() {
        return procedure(nodesContract.deleteAllocation).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', nodesContract)
                .deleteAllocation(input)
        })
    }

    @Implement(nodesContract.checkMyAdmission)
    checkMyAdmission() {
        return procedure(nodesContract.checkMyAdmission).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', nodesContract)
                .checkMyAdmission(input)
        })
    }

    @Implement(nodesContract.createMyAdmissionRequest)
    createMyAdmissionRequest() {
        return procedure(nodesContract.createMyAdmissionRequest).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', nodesContract)
                    .createMyAdmissionRequest(input)
            }
        )
    }

    @Implement(nodesContract.listMyAdmissionRequests)
    listMyAdmissionRequests() {
        return procedure(nodesContract.listMyAdmissionRequests).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', nodesContract)
                    .listMyAdmissionRequests(input)
            }
        )
    }

    @Implement(nodesContract.listAdmissionRequests)
    listAdmissionRequests() {
        return procedure(nodesContract.listAdmissionRequests).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', nodesContract)
                    .listAdmissionRequests(input)
            }
        )
    }

    @Implement(nodesContract.resolveAdmissionRequest)
    resolveAdmissionRequest() {
        return procedure(nodesContract.resolveAdmissionRequest).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', nodesContract)
                    .resolveAdmissionRequest(input)
            }
        )
    }
}
